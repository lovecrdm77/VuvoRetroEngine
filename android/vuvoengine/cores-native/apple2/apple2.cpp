// VuvoRetro Engine: AppleWin as a libretro core for one Apple II game held in memory.
// Copyright (C) 2026 GNSOFTECH. GPL-3.0-or-later.
//
// Runs the machine in the order of AppleWin's own ContinueExecution() (GPL-2.0-or-later, see there).
// Keyboard: RETRO_DEVICE_KEYBOARD asked with the key numbers of the MSX core (1-99), so that both
// computers share the app's keyboard.
#include "StdAfx.h"
#include "media.h"
#include "input.h"
#include "CardManager.h"
#include "Core.h"
#include "CPU.h"
#include "Disk.h"
#include "AppleClock.h"
#include "AppleDisk.h"
#include "FrameBase.h"
#include "Interface.h"
#include "Keyboard.h"
#include "Memory.h"
#include "MockingboardCardManager.h"
#include "NTSC.h"
#include "Registry.h"
#include "SaveState.h"
#include "SoundBuffer.h"
#include "SoundCore.h"
#include "Speaker.h"
#include "Utilities.h"
#include "Configuration/PropertySheet.h"
#include "Debugger/Debug.h"
#include "linux/registryclass.h"
#include "../resource/resource.h"
#include <zlib.h>
#include <algorithm>
#include <chrono>

#define API extern "C" __attribute__((visibility("default")))

// The parts of libretro.h used here.
struct Game { const char* path; const void* data; size_t size; const char* meta; };
struct Geometry { unsigned w, h, maxW, maxH; float aspect; };
struct AvInfo { Geometry geometry; double fps, hz; };
struct SystemInfo { const char *name, *version, *extensions; bool fullPath, blockExtract; };
struct DiscControl {
	bool (*eject)(bool);
	bool (*ejected)();
	unsigned (*index)();
	bool (*setIndex)(unsigned);
	unsigned (*count)();
	bool (*replace)(unsigned, const Game*);
	bool (*add)();
	bool (*setFirst)(unsigned, const char*);
	bool (*path)(unsigned, char*, size_t);
	bool (*label)(unsigned, char*, size_t);
};
static bool (*ask)(unsigned, void*);
static void (*show)(const void*, unsigned, unsigned, size_t);
static size_t (*play)(const int16_t*, size_t);
static void (*poll)();
static int16_t (*held)(unsigned, unsigned, unsigned, unsigned);

// AppleWin makes a sound sample every 23 cycles, so that is the rate.
enum { WIDTH = 560, HEIGHT = 192, CYCLES_A_SAMPLE = 23 };
static bool running;
static eApple2Type machine;
static int inserted = -1, second = -1;

// Settings live in memory, as AppleWin asks for them.
namespace {
struct Settings : Registry {
	std::map<std::string, std::map<std::string, std::string>> all;
	std::string getString(const std::string& s, const std::string& k) const override {
		const auto a = all.find(s);
		if (a == all.end() || !a->second.count(k)) throw std::runtime_error("not set");
		return a->second.at(k);
	}
	uint32_t getDWord(const std::string& s, const std::string& k) const override { return (uint32_t)std::stoul(getString(s, k)); }
	bool getBool(const std::string& s, const std::string& k) const override { return getDWord(s, k) != 0; }
	void putString(const std::string& s, const std::string& k, const std::string& v) override { all[s][k] = v; }
	void putDWord(const std::string& s, const std::string& k, uint32_t v) override { all[s][k] = std::to_string(v); }
	const std::map<std::string, std::map<std::string, std::string>>& getAllValues() const override { return all; }
	std::string getLocation() const override { return ""; }
};

// A sound of the machine: what is written comes out in the same order, without AppleWin's delay. The
// play position it is told lies always well behind, so that it never believes to be late or early;
// only the sound card's own clock is kept in step with how much is still waiting here.
struct Voice : SoundBuffer {
	const uint32_t size;
	const int channels;
	const bool speaker;
	std::vector<uint8_t> ring;
	std::vector<int16_t> waiting;  // pairs
	uint32_t end, from = 0;
	LONG volume = 0;
	DWORD status = 0;
	bool whole = false;
	Voice(uint32_t n, int c, bool s) : size(n), channels(c), speaker(s), ring(n), end(n / 8 * 3) {}
	uint32_t played() const {
		int back = (int)(size / 8 * 3);
		if (!speaker) back += std::min<int>((int)waiting.size() * 2 * channels / 2, size / 4) - 4096;
		return (end + size - back) % size;
	}
	HRESULT SetCurrentPosition(DWORD) override { return DS_OK; }
	HRESULT GetCurrentPosition(LPDWORD p, LPDWORD w) override { *p = *w = played(); return DS_OK; }
	HRESULT Lock(DWORD at, DWORD n, LPVOID* a, DWORD* an, LPVOID* b, DWORD* bn, DWORD flags) override {
		whole = flags & DSBLOCK_ENTIREBUFFER || n >= size;
		if (whole) { at = 0; n = size; }
		at %= size;
		from = at;
		const DWORD one = std::min<DWORD>(n, size - at);
		*a = &ring[at];
		*an = one;
		if (b && bn) { *b = n > one ? ring.data() : nullptr; *bn = n - one; }
		return DS_OK;
	}
	HRESULT Unlock(LPVOID, DWORD an, LPVOID, DWORD bn) override {
		if (whole) return DS_OK;
		const uint32_t n = an + bn;
		for (uint32_t i = 0; i + 2 * channels <= n; i += 2 * channels) {
			int16_t l, r;
			memcpy(&l, &ring[(from + i) % size], 2);
			memcpy(&r, &ring[(from + i + 2 * (channels - 1)) % size], 2);
			waiting.push_back(l);
			waiting.push_back(r);
		}
		end = (from + n) % size;
		return DS_OK;
	}
	HRESULT Stop() override { status = 0; waiting.clear(); return DS_OK; }
	HRESULT Play(DWORD, DWORD, DWORD) override { status = DSBSTATUS_PLAYING | DSBSTATUS_LOOPING; return DS_OK; }
	HRESULT SetVolume(LONG v) override { volume = v; return DS_OK; }
	HRESULT GetVolume(LONG* v) override { *v = volume; return DS_OK; }
	HRESULT GetStatus(LPDWORD s) override { *s = status; return DS_OK; }
	HRESULT Restore() override { return DS_OK; }
};
std::vector<std::weak_ptr<Voice>> voices;

struct Frame : FrameBase {
	std::vector<uint8_t> dots;
	void Initialize(bool reset) override {
		Video& v = GetVideo();
		dots.resize(sizeof(bgra_t) * v.GetFrameBufferWidth() * v.GetFrameBufferHeight());
		v.Initialize(dots.data(), reset);
	}
	void Destroy() override { dots.clear(); GetVideo().Destroy(); }
	void FrameDrawDiskLEDS() override {}
	void FrameDrawDiskStatus() override {}
	void FrameRefreshStatus(int) override {}
	void FrameUpdateApple2Type() override {}
	void FrameSetCursorPosByMousePos() override {}
	bool GetFullScreenShowSubunitStatus() override { return false; }
	void SetFullScreenShowSubunitStatus(bool) override {}
	void SetWindowedModeShowDiskiiStatus(bool) override {}
	bool GetBestDisplayResolutionForFullScreen(UINT&, UINT&, UINT, UINT) override { return false; }
	int SetViewportScale(int n, bool) override { return n; }
	void SetLoadedSaveStateFlag(const bool) override {}
	void VideoPresentScreen() override {}
	void ResizeWindow() override {}
	std::string said;
	int FrameMessageBox(LPCSTR text, LPCSTR, UINT) override { said = text; fprintf(stderr, "%s\n", text); return IDOK; }
	void GetBitmap(WORD, LONG n, LPVOID out) override { memset(out, 0, n); }  // only for machines we do not offer
	std::shared_ptr<NetworkBackend> CreateNetworkBackend(const std::string&) override { return nullptr; }
	std::shared_ptr<SoundBuffer> CreateSoundBuffer(uint32_t size, uint32_t, int channels, const char* name) override {
		auto v = std::make_shared<Voice>(size, channels, !strcmp(name, "Spkr"));
		voices.push_back(v);
		return v;
	}
	// The ROMs of the player; what was not given is empty, and the machine that needs it is not chosen.
	BYTE* GetResource(WORD id, LPCSTR, uint32_t size) override {
		static const struct { int id, role; } roms[] = {{IDR_APPLE2_ROM, PartApple2}, {IDR_APPLE2_PLUS_ROM, PartPlus}, {IDR_APPLE2_JPLUS_ROM, PartJPlus},
			{IDR_APPLE2E_ROM, PartE}, {IDR_APPLE2E_ENHANCED_ROM, PartEnhanced}, {IDR_APPLE2_VIDEO_ROM, PartVideo2}, {IDR_APPLE2_JPLUS_VIDEO_ROM, PartVideoJ},
			{IDR_APPLE2E_ENHANCED_VIDEO_ROM, PartVideoE}, {IDR_DISK2_16SECTOR_FW, PartDisk2}, {IDR_DISK2_13SECTOR_FW, PartDisk2_13}};
		static std::vector<uint8_t> none;
		for (auto& r : roms) if (r.id == id) {
			const Part* p = partOf(r.role);
			if (p && p->size == size) return (BYTE*)p->data;
		}
		none.assign(size, 0);
		return none.data();
	}
	void Restart() override {}  // after a refused state, which "said" tells
	std::string Video_GetScreenShotFolder() const override { return ""; }
};
std::shared_ptr<Settings> settings;
std::shared_ptr<Frame> frame;
}  // namespace

IPropertySheet& GetPropertySheet() { static CPropertySheet sheet; return sheet; }
FrameBase& GetFrame() { return *frame; }
Video& GetVideo() { static Video video; return video; }
bool DSAvailable() { return true; }
int MessageBox(HWND, LPCSTR text, LPCSTR title, UINT type) { return GetFrame().FrameMessageBox(text, title, type); }
void SingleStep(bool) {}
// No tape recorder: nothing comes in.
BYTE __stdcall TapeRead(WORD, WORD, BYTE, BYTE, ULONG cycles) { return MemReadFloatingBus(0, cycles); }
BYTE __stdcall TapeWrite(WORD, WORD, BYTE, BYTE, ULONG cycles) { return MemReadFloatingBus(cycles); }

static Disk2InterfaceCard* drive() {
	CardManager& cards = GetCardMgr();
	return cards.QuerySlot(SLOT6) == CT_Disk2 ? dynamic_cast<Disk2InterfaceCard*>(&cards.GetRef(SLOT6)) : nullptr;
}
static void insert(int i) {
	if (i < 0 || i >= disksCount() || !drive()) return;
	drive()->InsertDisk(DRIVE_1, diskName(i), false, false);
	inserted = i;
}

// The machine: what the player chose, else what a WOZ disk says it was made for, else the newest
// there are ROMs for. Bits of WOZ 2's "compatible hardware": II, II Plus, IIe, IIc, IIe enhanced.
static bool thirteen;  // the disk starts with 13 sectors to a track
static bool choose() {
	const bool letters = partOf(PartVideoE), old = partOf(PartVideo2);
	const bool have[] = {false, partOf(PartApple2) && old, partOf(PartPlus) && old, partOf(PartE) && letters, partOf(PartEnhanced) && letters};
	static const eApple2Type types[] = {A2TYPE_APPLE2, A2TYPE_APPLE2, A2TYPE_APPLE2PLUS, A2TYPE_APPLE2E, A2TYPE_APPLE2EENHANCED};
	static const int bits[] = {0, 1, 2, 4, 16};
	const Part* disk = partOf(PartDisk);
	int pick = partsMachine();
	if (!partOf(PartDisk2)) return false;
	const auto needs = disk ? appledisk::read(appledisk::Bytes(disk->data, disk->data + disk->size)) : appledisk::Needs();
	thirteen = needs.thirteen && partOf(PartDisk2_13);
	if (pick < 1 || pick > 4 || !have[pick]) {
		pick = 0;
		for (int i = 4; i && !pick; i--) if (have[i] && (needs.machines & bits[i])) pick = i;
		for (int i = 4; i && !pick; i--) if (have[i]) pick = i;
	}
	machine = types[pick];
	return pick > 0;
}

static bool eject(bool) { return true; }
static bool ejected() { return false; }
static unsigned discIndex() { return inserted < 0 ? 0 : inserted; }
static void forget();
// The second drive is explicit. When both drives are occupied, moving
// one of their disks to the opposite drive exchanges the two.
API int vuvo_drive2() { return second; }
static bool discSet(unsigned request) {
 const bool other = request >= 256;
 const int i = int(request & 255);
 auto card = drive();
 if (!card || request >= 512 || i >= disksCount()) return false;
 int &slot = other ? second : inserted, &rest = other ? inserted : second;
 if (i == slot) return true;
 const auto unit = other ? DRIVE_2 : DRIVE_1, opposite = other ? DRIVE_1 : DRIVE_2;
 int old = slot; bool exchange = i == rest;
 if (exchange && other && old < 0) return false;
 auto putDisk = [&](int d,int n){return n<0||card->InsertDisk(d,diskName(n),false,false)==eIMAGE_ERROR_NONE;};
 card->EjectDisk(unit);
 if(exchange)card->EjectDisk(opposite);
 if(!putDisk(unit,i)||(exchange&&!putDisk(opposite,old))){
  card->EjectDisk(unit);putDisk(unit,old);
  if(exchange)putDisk(opposite,rest);
  return false;
 }
 slot=i;if(exchange)rest=old;
 forget();return true;
}
static unsigned discCount() { return disksCount(); }
static bool no2(unsigned, const Game*) { return false; }
static bool no() { return false; }

API unsigned retro_api_version() { return 1; }
API void retro_set_environment(bool (*f)(unsigned, void*)) { ask = f; }
API void retro_set_video_refresh(void (*f)(const void*, unsigned, unsigned, size_t)) { show = f; }
API void retro_set_audio_sample(void (*)(int16_t, int16_t)) {}
API void retro_set_audio_sample_batch(size_t (*f)(const int16_t*, size_t)) { play = f; }
API void retro_set_input_poll(void (*f)()) { poll = f; }
API void retro_set_input_state(int16_t (*f)(unsigned, unsigned, unsigned, unsigned)) { held = f; }
API void retro_init() {}
API void retro_deinit() {}
API void retro_get_system_info(SystemInfo* s) { *s = {"AppleWin for VuvoRetro", "b218caa", "vap2", false, false}; }
API void retro_get_system_av_info(AvInfo* a) {
	a->geometry = {WIDTH, HEIGHT, WIDTH, HEIGHT*2, 4.0f / 3};
	a->fps = CLK_6502_NTSC / 17030;
	a->hz = CLK_6502_NTSC / CYCLES_A_SAMPLE;
}

API void retro_unload_game() {
	if (running) {
		GetCardMgr().Destroy();
		MemDestroy();
		SpkrDestroy();
		CpuDestroy();
		DebugDestroy();
		frame->Destroy();
	}
	running = false;
	voices.clear();
}
API bool retro_load_game(const Game* game) {
	int format = 1;  // XRGB8888
	DiscControl control = {eject, ejected, discIndex, discSet, discCount, no2, no};
	if (!game || !ask(10, &format) || !partsTake(game->data, game->size) || !disksOpen() || !choose()) return false;
	forget();
	vuvoDiskReads = 0;
	settings = std::make_shared<Settings>();
	Registry::instance = settings;
	frame = std::make_shared<Frame>();
	settings->putDWord(REG_CONFIG, REGVALUE_APPLE2_TYPE, machine);
	settings->putDWord(REG_CONFIG, REGVALUE_CPU_TYPE, machine == A2TYPE_APPLE2EENHANCED ? CPU_65C02 : CPU_6502);
	settings->putDWord(REG_CONFIG, REGVALUE_VIDEO_MODE, VT_COLOR_VIDEOCARD_RGB);
	settings->putDWord(REG_CONFIG, REGVALUE_VIDEO_STYLE, VS_NONE);
	settings->putDWord(REG_CONFIG, REGVALUE_NO_SLOT_CLOCK, 0);
	// Keep the model's language/auxiliary memory and the drives independent of slots 4 and 5.
	const SS_CARDTYPE music = partsSound() == 3 ? CT_Empty : partsSound() == 2 ? CT_Phasor : CT_MockingboardC;
	const SS_CARDTYPE cards[] = {machine == A2TYPE_APPLE2 ? CT_Empty : machine == A2TYPE_APPLE2PLUS ? CT_LanguageCard : CT_LanguageCardIIe,
		CT_Empty, CT_Empty, CT_Empty, music, partsSound() == 1 ? CT_MockingboardC : CT_Empty, CT_Disk2, CT_Empty};
	for (UINT slot = SLOT0; slot < NUM_SLOTS; slot++) settings->putDWord(RegGetConfigSlotSection(slot), REGVALUE_CARD_TYPE, cards[slot]);
	settings->putDWord(RegGetConfigSlotSection(SLOT6), REGVALUE_DISKII_13_SECTOR_FIRMWARE, thirteen);
	ask(58, &control);
	try {
		g_nAppMode = MODE_RUNNING;
		GetVideo().SetVidHD(false);
		LoadConfiguration(false);
		SetCurrentCLK6502();
		SpkrInitialize();
		MemInitialize();
		GetCardMgr().Reset(true);
		DebugInitialize();
		KeybReset();
		frame->Initialize(true);
		second=-1;insert(0);
	} catch (const std::exception&) { return false; }
	return running = drive() && !drive()->IsDriveEmpty(DRIVE_1);
}

// What each key types: alone and with SHIFT. The numbers are those of the app's keyboard.
static int typed(int n, bool shift, bool ctrl) {
	static const char* const rows[][2] = {{"1234567890-=\\", "!@#$%^&*()_+|"}, {"QWERTYUIOP[]", "QWERTYUIOP{}"}, {"ASDFGHJKL;'`", "ASDFGHJKL:\"~"}, {"ZXCVBNM,./", "ZXCVBNM<>?"}};
	static const int first[] = {12, 27, 41, 54};
	int c = -1;
	for (int r = 0; r < 4; r++) if (n >= first[r] && n < first[r] + (int)strlen(rows[r][0])) c = rows[r][shift][n - first[r]];
	switch (n) {
	case 11: c = 27; break;
	case 26: c = 9; break;
	case 10: c = 127; break;
	case 25: case 73: c = 8; break;
	case 76: c = 21; break;
	case 74: c = IsAppleIIe(machine) ? 11 : -1; break;
	case 75: c = IsAppleIIe(machine) ? 10 : -1; break;
	case 39: c = 13; break;
	case 69: c = 32; break;
	}
	if (ctrl && c >= '@' && c <= '_') c &= 31;
	return c;
}
static void input() {
	static uint8_t was[100];
	static int last = -1;
	uint8_t down[100] = {};
	poll();
	for (int i = 1; i < 100; i++) down[i] = held(0, 3, 0, i) ? 1 : 0;
	const bool left = held(0, 1, 0, 6), right = held(0, 1, 0, 7), up = held(0, 1, 0, 4), low = held(0, 1, 0, 5);
	const bool a = held(0, 1, 0, 8), b = held(0, 1, 0, 0);
	// Apple games read the stick or the keys, so the pad is whichever the game looks at.
	joystickSet(left ? 0 : right ? 255 : 128, up ? 0 : low ? 255 : 128, a || down[67], b || down[71]);
	if (!joystickUsed()) {
		down[73] |= left;
		down[76] |= right;
		down[74] |= up;
		down[75] |= low;
		down[69] |= a;
		down[39] |= b;
	}
	down[39] |= held(0, 1, 0, 3) || held(0, 1, 0, 9);
	down[11] |= held(0, 1, 0, 2) || held(0, 1, 0, 1);
	bool any = false;
	for (int i = 1; i < 100; i++) if (i != 53 && i != 40 && i != 67 && i != 71) {
		if (down[i] && !was[i]) last = i;
		any |= down[i];
	}
	if (last >= 0 && !down[last]) last = -1;
	memcpy(was, down, sizeof(was));
	keyboardTick(last < 0 ? -1 : typed(last, down[53], down[40]), any);
}

static void sound(int pairs) {
	static std::vector<int16_t> out;
	out.assign(pairs * 2, 0);
	for (size_t i = 0; i < voices.size(); i++) {
		auto v = voices[i].lock();
		if (!v) { voices.erase(voices.begin() + i--); continue; }
		auto& w = v->waiting;
		const size_t n = std::min(w.size(), out.size());
		// The speaker alone is as loud as it gets, so it stands back a little for the music.
		for (size_t s = 0; s < n; s++) out[s] = (int16_t)std::clamp(out[s] + (v->speaker ? w[s] / 2 : w[s]), -32768, 32767);
		w.erase(w.begin(), w.begin() + n);
		if (w.size() > out.size() * 8) w.erase(w.begin(), w.end() - out.size() * 2);
	}
	play(out.data(), pairs);
}

static unsigned applePrefs() {
 unsigned p=0;
 ask(0x20040, &p);
 Video& v=GetVideo();
 static const VideoType_e modes[]={VT_COLOR_VIDEOCARD_RGB,VT_COLOR_IDEALIZED,VT_COLOR_TV,VT_MONO_WHITE,VT_MONO_GREEN,VT_MONO_AMBER};
 const auto mode=modes[(p&7)%6];
 const auto style=(p&8)?VS_HALF_SCANLINES:VS_NONE;
 if(v.GetVideoType()!=mode || v.GetVideoStyle()!=style){
  v.SetVideoType(mode);v.SetVideoStyle(style);v.VideoReinitialize(false);
 }
 return p;
}
static void picture() {
	// AppleWin draws every line twice, the lowest first, blue first.
	Video& v = GetVideo();
	const unsigned w = v.GetFrameBufferWidth(), top = v.GetFrameBufferBorderHeight(), side = v.GetFrameBufferBorderWidth(), h = v.GetFrameBufferHeight();
	const unsigned step = v.GetVideoStyle()==VS_HALF_SCANLINES ? 1 : 2;
	static uint32_t out[HEIGHT*2][WIDTH];
	const uint32_t* dots = (const uint32_t*)v.GetFrameBuffer();
	for (int y = 0; y < HEIGHT*2/step; y++) memcpy(out[y], dots + (size_t)(h - 1 - top - step * y) * w + side, sizeof(out[y]));
	show(out, WIDTH, HEIGHT*2/step, sizeof(out[0]));
}

// A moment of the game: AppleWin's text, what the disks hold, the disk in the drive.
struct Moment { std::string text; std::vector<uint8_t> saves; int disk = 0, drive2 = -1; };
static void flush() { if (drive()) { drive()->FlushCurrentTrack(DRIVE_1); drive()->FlushCurrentTrack(DRIVE_2); } }
static void take(Moment& m) {
	flush();
	Snapshot_SetFilename("/state.yaml");
	Snapshot_SaveState();
	m.text.swap(stateText);
	m.saves.resize(savesSize());
	if (!m.saves.empty()) savesGet(m.saves.data());
	m.disk = inserted;m.drive2=second;
}
static bool put(const Moment& m) {
	// Out with the disks first: the machine still writes back the track it has changed.
	if (drive()) { drive()->EjectDisk(DRIVE_1); drive()->EjectDisk(DRIVE_2); }
	savesSet(m.saves.data(), m.saves.size());
	stateText = m.text;
	Snapshot_SetFilename("/state.yaml");
	frame->said.clear();
	try { Snapshot_LoadState(); } catch (const std::exception&) { return false; }
	inserted = m.disk;second=m.drive2;
	return drive() && frame->said.empty();
}

// The disk a game waits for goes in by itself. A game that does not find it reads the same few tracks
// in vain each time a key is pressed. When that has happened twice, the moment before is played again,
// unseen, with every other disk: the one that alone leads on is the right one, and the game goes on
// from there. Only what the game does counts, not what the disks are called.
enum { READ = 30, QUIET = 120, LONGEST = 600, AFTER = 150, SAME = 12, SCREEN = 0x400 + 0x4000 };
namespace {
struct Reading {  // while the motor runs; DOS stops it for a moment between two sectors
	std::vector<uint8_t> tracks;  // where the head stayed long enough to read
	int track = -1, stay = 0, frames = 0;
	bool wrote = false;
	std::vector<uint8_t> screen;
	void look(int t) {
		if (t != track) { track = t; stay = 0; }
		if (++stay == READ) keep();
	}
	void stop() { if (track >= 0) keep(); track = -1; }  // where the motor stopped it was reading, however short
	void keep() { if ((tracks.empty() || tracks.back() != track) && tracks.size() < 64) tracks.push_back((uint8_t)track); }
};
}
static Reading reading, before;  // the one going on, the last one that led nowhere
static bool turning, over;
static int quiet;
static Moment begun;
static int silence;  // pictures to wait before it is tried again
static Reading* watched = &reading;
// What a search that ran out of time has seen, [0] with nothing changed; the next key goes on from there.
struct Try { int disk; Reading read; Moment end; int lead = 0; };
static std::vector<Try> tried;
static int onward;
static void forget() { turning = over = false; before = Reading(); silence = 0; tried.clear(); }
static void look() {
	Disk2InterfaceCard* d = drive();
	const bool live = watched == &reading;
	if (!d || !d->IsConditionForFullSpeed()) {
		watched->stop();
		if (live && turning && ++quiet >= QUIET) { turning = false; over = true; }
		return;
	}
	if (live) {
		quiet = 0;
		if (over) return;  // watch() looks at that first
		if (!turning) { take(begun); reading = Reading(); turning = true; }
	}
	Disk_Status_e light = DISK_STATUS_OFF;
	d->GetLightStatus(&light, nullptr);
	if (light == DISK_STATUS_WRITE) watched->wrote = true;
	watched->look(d->GetCurrentTrack());
}
static std::vector<uint8_t> screen() {
	std::vector<uint8_t> s(SCREEN);
	for (int a = 0; a < SCREEN; a += 256) memcpy(&s[a], MemGetMainPtr((WORD)(a < 0x400 ? 0x400 + a : 0x2000 + a - 0x400)), 256);
	return s;
}
static int unlike(const std::vector<uint8_t>& a, const std::vector<uint8_t>& b) {
	if (a.size() != b.size()) return SCREEN;
	int n = 0;
	for (size_t i = 0; i < a.size(); i++) n += a[i] != b[i];
	return n;
}

// While the drive turns and nothing is to be heard, AppleWin runs as fast as it can: so does this,
// up to twelve pictures at once, as long as there is time. The disk itself is read as slowly as ever.
enum { FAST = 12, PICTURE = 17030 };
static void cycles(uint32_t n, bool draw) {
	for (uint32_t done = 0; done < n;) {
		const uint32_t ran = CpuExecute(std::min<uint32_t>(1020, n - done), draw);
		done += ran;
		g_dwCyclesThisFrame = (g_dwCyclesThisFrame + ran) % PICTURE;
		GetCardMgr().Update(ran);
		SpkrUpdate(ran);
		if (discCount() > 2) look();
	}
}
static void hush() { for (auto& v : voices) if (auto p = v.lock()) p->waiting.clear(); }
enum Found { FOUND, NONE, MORE };
static Found search(int length) {
	const auto start = std::chrono::steady_clock::now();
	const int count = discCount() - 1, now = begun.disk;  // without the empty one
	Moment here;
	take(here);
	if (tried.empty()) onward = 0;
	bool fine = true, cut = false;
	int done = 0;
	// The page waits five seconds for a picture: on a slow phone the search stops before that, and goes on at the next key.
	const auto spent = [&] { return std::chrono::duration<double>(std::chrono::steady_clock::now() - start).count(); };
	for (; onward < count && fine; onward++, done++) {
		if (onward > 1 && done && spent() > 2.5) { cut = true; break; }
		Try t;
		t.disk = (now + onward) % count;
		if (!(fine = put(begun))) break;
		if (onward) insert(t.disk);
		watched = &t.read;
		g_bFullSpeed = true;
		for (int f = 0; f < length + AFTER && !cut; f++) {
			cycles(PICTURE, false);
			if (f % 30 == 29) cut = spent() > 3.5;
		}
		g_bFullSpeed = false;
		watched = &reading;
		hush();
		if (cut) {
			// One that had all the time there is will not get further the next time.
			if (!done) { if (!onward) fine = false; onward++; }
			break;
		}
		t.read.screen = screen();
		if (onward) take(t.end);
		tried.push_back(std::move(t));
	}
	// How far each led: tracks no disk had to be asked twice for, then the picture.
	Try* best = nullptr;
	if (fine) for (auto& t : tried) {
		const Try& none = tried[0];
		if (&t == &none || t.end.text.empty()) continue;
		int like = 0;
		for (auto& o : tried) like += o.read.tracks == t.read.tracks && unlike(o.read.screen, t.read.screen) <= SAME;
		if (like > 1) continue;
		auto kinds = [](std::vector<uint8_t> v) { std::sort(v.begin(), v.end()); return (int)(std::unique(v.begin(), v.end()) - v.begin()); };
		t.lead = (kinds(t.read.tracks) - kinds(none.read.tracks)) * SCREEN + unlike(t.read.screen, none.read.screen);
		if (t.lead > SAME && (!best || t.lead > best->lead)) best = &t;
	}
	if (best && put(best->end)) return FOUND;
	put(here);
	for (auto& t : tried) t.end = Moment();
	return fine && cut && onward < count ? MORE : NONE;
}
static void watch() {
	if (silence) silence--;
	if (turning) reading.frames++;
	if (!over) return;
	over = false;
	reading.screen = screen();
	const bool vain = !reading.wrote && !reading.tracks.empty() && reading.tracks.size() < 24 && reading.frames < LONGEST && inserted == begun.disk;
	if (vain && !silence && reading.tracks == before.tracks && unlike(reading.screen, before.screen) <= SAME) {
		const Reading again = reading;
		std::vector<Try> kept = std::move(tried);
		forget();
		tried = std::move(kept);
		const Found found = search(again.frames);
		if (found == MORE) before = again;
		else { tried.clear(); silence = found == FOUND ? 60 : 600; }
	} else { before = vain ? reading : Reading(); tried.clear(); }
}
API void retro_run() {
	static uint32_t rest;
	input();
	const auto pref=applePrefs();
 static const unsigned clocks[]={10,15,20,40};
 const bool skip=vuvo::tickDisk(drive(),!(pref&16),clocks[(pref>>5)&3],[]{
  cycles(PICTURE,false);
  if (discCount() > 2 && second<0) watch();
 });
 cycles(PICTURE*g_dwSpeed/10,true);
 if(skip)hush();
 if (discCount() > 2 && second<0) watch();
	rest += PICTURE;
	sound(rest / CYCLES_A_SAMPLE);
	rest %= CYCLES_A_SAMPLE;
	picture();
}
API void retro_reset() {
	const int disk = inserted;
	forget();
	ResetMachineState();
	if (drive() && drive()->IsDriveEmpty(DRIVE_1)) insert(disk);
}

// A state: "VAP1", size of the text, size of the saves, disk in the drive, the saves, the text packed.
static std::vector<uint8_t> packed;
static void pack() {
	Moment m;
	take(m);
	uLongf n = compressBound(m.text.size());
	const uint32_t saves = (uint32_t)m.saves.size(), head[] = {0x31504156, (uint32_t)m.text.size(), saves, (uint32_t)m.disk | (uint32_t)(m.drive2+1)<<8};
	packed.resize(sizeof(head) + saves + n);
	memcpy(packed.data(), head, sizeof(head));
	if (saves) memcpy(&packed[sizeof(head)], m.saves.data(), saves);
	if (compress2(&packed[sizeof(head) + saves], &n, (const Bytef*)m.text.data(), m.text.size(), 1) != Z_OK) { packed.clear(); return; }
	packed.resize(sizeof(head) + saves + n);
}
API size_t retro_serialize_size() { pack(); return packed.size(); }
API bool retro_serialize(void* to, size_t size) {
	if (packed.empty()) pack();
	if (packed.empty() || size < packed.size()) return false;
	memcpy(to, packed.data(), packed.size());
	packed.clear();
	return true;
}
API bool retro_unserialize(const void* from, size_t size) {
	const uint8_t* in = (const uint8_t*)from;
	uint32_t head[4];
	if (size < sizeof(head)) return false;
	memcpy(head, in, sizeof(head));
	if (head[0] != 0x31504156 || head[1] > 64 << 20 || head[2] > size - sizeof(head) || (int)(head[3]&255) >= disksCount() || (head[3]>>8) > (uint32_t)disksCount()) return false;
	in += sizeof(head);
	size -= sizeof(head);
	Moment m;
	m.text.resize(head[1]);
	m.saves.assign(in, in + head[2]);
	m.disk = int(head[3]&255);m.drive2=int(head[3]>>8)-1;
	uLongf n = m.text.size();
	if (uncompress((Bytef*)&m.text[0], &n, in + head[2], size - head[2]) != Z_OK || n != m.text.size()) return false;
	forget();
	return put(m);
}
API size_t vuvo_saves_size() { flush(); return savesSize(); }
API void vuvo_saves_get(void* to) { savesGet((uint8_t*)to); }
API void vuvo_saves_set(const void* from, size_t size) {
	const int disk = inserted;
	if (drive()) drive()->EjectDisk(DRIVE_1);
	forget();
	savesSet((const uint8_t*)from, size);
	insert(disk);
}
API void* retro_get_memory_data(unsigned) { return nullptr; }
API size_t retro_get_memory_size(unsigned) { return 0; }
