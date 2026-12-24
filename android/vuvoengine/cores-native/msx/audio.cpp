// VuvoRetro Engine, GPL-3.0-or-later. MSX-AUDIO and MoonSound via ymfm (BSD-3-Clause).
#include "ymfm_opl.h"
extern "C" {
#include "media.h"
#include "Board.h"
#include "SaveState.h"
#include "DeviceManager.h"
#include "MediaDb.h"
#include "IoPort.h"
}

namespace {
struct Sound : ymfm::ymfm_interface {
	const Part& part;
	const bool moon;
	const unsigned clock;
	Mixer* mix = boardGetMixer();
	int handle, device;
	UInt32 rate = mixerGetSampleRate(mix), phase = 0, busy = 0;
	Int32 buffer[AUDIO_STEREO_BUFFER_SIZE] = {};
	// Each chip owns its own ymfm engine callback pointer. Only construct the selected one.
	union { ymfm::y8950 audio; ymfm::ymf278b opl4; };
	std::vector<uint8_t> ram;
	struct Timer { Sound* sound; int id; BoardTimer* timer; UInt32 deadline; bool active; } timers[2] = {};

	static void fire(void* ref, UInt32) {
		auto& t = *static_cast<Timer*>(ref);
		t.active = false;
		t.sound->m_engine->engine_timer_expired(t.id);
	}
	UInt32 ticks(unsigned n) { return (uint64_t(n) * boardFrequency() + clock - 1) / clock; }
	void ymfm_set_timer(uint32_t i, int32_t clocks) override {
		auto& t = timers[i];
		if (!t.timer) return;
		boardTimerRemove(t.timer);
		if ((t.active = clocks >= 0)) boardTimerAdd(t.timer, t.deadline = boardSystemTime() + ticks(clocks));
	}
	void ymfm_set_busy_end(uint32_t n) override { busy = boardSystemTime() + ticks(n); }
	bool ymfm_is_busy() override { return int32_t(busy - boardSystemTime()) > 0; }
	void ymfm_update_irq(bool on) override { (on ? boardSetInt : boardClearInt)(moon ? 8 : 16); }
	uint8_t ymfm_external_read(ymfm::access_class type, uint32_t a) override {
		if (type == ymfm::ACCESS_IO) return 0xff;
		if (moon && a < 0x200000) return part.data[a];
		return ram[a & (ram.size()-1)];
	}
	void ymfm_external_write(ymfm::access_class type, uint32_t a, uint8_t v) override {
		if (type != ymfm::ACCESS_IO && (!moon || a >= 0x200000)) ram[a & (ram.size()-1)] = v;
	}
	int port(int i) const { return !moon ? 0xc0+i : i < 4 ? 0xc4+i : 0x7e + i-4; }
	int offset(int p) const { return !moon ? p&1 : (p&255) < 0xc4 ? 4+(p&1) : p&3; }
	static UInt8 read(void* ref, UInt16 port) {
		auto& s = *static_cast<Sound*>(ref);
		mixerSync(s.mix);
		return s.moon ? s.opl4.read(s.offset(port)) : s.audio.read(s.offset(port));
	}
	static void write(void* ref, UInt16 port, UInt8 value) {
		auto& s = *static_cast<Sound*>(ref);
		mixerSync(s.mix);
		if (s.moon) s.opl4.write(s.offset(port), value);
		else s.audio.write(s.offset(port), value);
	}
	static Int32* play(void* ref, UInt32 n) {
		auto& s = *static_cast<Sound*>(ref);
		for (unsigned i=0; i<n; i++) {
			if (s.moon) {
				ymfm::ymf278b::output_data out;
				s.opl4.generate(&out);
				s.buffer[2*i] = out.data[4];
				s.buffer[2*i+1] = out.data[5];
			} else {
				ymfm::y8950::output_data out;
				s.phase += s.audio.sample_rate(s.clock);
				do { s.audio.generate(&out); s.phase -= s.rate; } while (s.phase >= s.rate);
				s.buffer[i] = out.data[0];
			}
		}
		return s.buffer;
	}
	void state(bool saving) {
		SaveState* s = saving ? saveStateOpenForWrite("vuvoYmfm") : saveStateOpenForRead("vuvoYmfm");
		std::vector<uint8_t> bytes;
		auto transfer = [&](bool toBytes) {
			ymfm::ymfm_saved_state st(bytes,toBytes);
			if (moon) opl4.save_restore(st); else audio.save_restore(st);
			st.save_restore(phase);
			st.save_restore(busy);
			for (auto& t : timers) { st.save_restore(t.active); st.save_restore(t.deadline); }
		};
		transfer(true);
		if (saving) {
			saveStateSet(s,"size",bytes.size());
			saveStateSetBuffer(s,"chip",bytes.data(),bytes.size());
			saveStateSetBuffer(s,"ram",ram.data(),ram.size());
		} else if (saveStateGet(s,"size",0) == bytes.size()) {
			saveStateGetBuffer(s,"chip",bytes.data(),bytes.size());
			saveStateGetBuffer(s,"ram",ram.data(),ram.size());
			transfer(false);
			phase %= rate;
			for (auto& t : timers) {
				boardTimerRemove(t.timer);
				if (t.active) boardTimerAdd(t.timer,t.deadline);
			}
		}
		saveStateClose(s);
	}
	static void reset(void* ref) {
		auto& s = *static_cast<Sound*>(ref);
		s.phase = 0;
		s.busy = boardSystemTime();
		if (s.moon) s.opl4.reset(); else s.audio.reset();
	}
	Sound(const Part& p) : part(p), moon(p.role == PART_MOON), clock(moon ? 33868800 : 3579545),
		ram(moon ? 0x80000 : 0x40000) {
		if (moon) new (&opl4) ymfm::ymf278b(*this); else new (&audio) ymfm::y8950(*this);
		for (int i=0; i<2; i++) timers[i] = {this,i,boardTimerCreate(fire,&timers[i]),0,false};
		DeviceCallbacks cb = {[](void* p){ delete static_cast<Sound*>(p); },reset,
			[](void* p){ static_cast<Sound*>(p)->state(true); },[](void* p){ static_cast<Sound*>(p)->state(false); }};
		device = deviceManagerRegister(moon ? ROM_MOONSOUND : ROM_MSXAUDIO,&cb,this);
		handle = mixerRegisterChannel(mix,moon ? MIXER_CHANNEL_MOONSOUND : MIXER_CHANNEL_MSXAUDIO,moon,play,
			[](void* p, UInt32 r){ static_cast<Sound*>(p)->rate = r; },this);
		for (int i=0; i<(moon ? 6 : 2); i++) ioPortRegister(port(i),read,write,this);
		reset(this);
	}
	~Sound() {
		for (auto& t : timers) boardTimerDestroy(t.timer);
		for (int i=0; i<(moon ? 6 : 2); i++) ioPortUnregister(port(i));
		mixerUnregisterChannel(mix,handle);
		deviceManagerUnregister(device);
		if (moon) opl4.~ymf278b(); else audio.~y8950();
	}
};
}
extern "C" int vuvoSound(const Part* p) {
	if (p->role == PART_MOON && p->size != 0x200000) return 0;
	new Sound(*p);
	return 1;
}
