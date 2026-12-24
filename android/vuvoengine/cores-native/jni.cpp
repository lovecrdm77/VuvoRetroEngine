// VuvoRetro Engine: JNI door to the libretro cores (GPL-3.0-or-later, see cores-native/README.md).
// The same requests and answers as snes-native/native/jni.cpp. Every call runs on one app thread.
// Each game gets a freshly loaded core library: the cores keep their state in globals.
// Open:  op, core, kind, 0, ROM            -> 0,0,0,0, state size, battery size, sound rate
// Frame: op, frames to run unseen first,0,0, buttons, keys (MSX, Apple II, DOS: 13 bytes, one bit a key),
//        touch (DOS: fingers on the picture, i16 x, y of the first, +-32767) -> 0, 0, u16 picture aspect * 10000, w, h, sound pairs,
//        frame (24 bits) and from bit 24 the disk in the drive of an MSX, Apple II or PC + 1 (0 = not told), f64 fps, RGBA, sound
// Save:  op                                -> 0,0,0,0, state size, battery size, state, battery
// Load:  op, 0,0,0, state size, state, battery;  Reset: op, 1 = a DOS game starts with the list of its programs
// Disc:  op, 0,0,0, number or -1 = only ask    -> 0,0,0,0, discs, number of the one in the drive
// PlayStation games are far too large to pass along: the app hands over open files first (setFiles)
// and the core reads them in place. Their ROM bytes are not looked at.
// An MSX game is one block of all its files: cartridge, disks, system ROMs (msx/parts.c). So is an
// Apple II game (apple2/files.cpp).
// A DOS game is an open file too, a ZIP read in place; its ROM bytes are "VDOS", 1 = start with the list of
// programs, 0,0,0, and the title of the game. Its state is packed and holds all of the PC's memory. What the
// game wrote goes into a fresh start of it before the state is loaded.
#include <dlfcn.h>
#include <jni.h>
#include <strings.h>
#include <unistd.h>
#include <algorithm>
#include <cerrno>
#include <cmath>
#include <cstdarg>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <exception>
#include <string>
#include <thread>
#include <vector>
#include <zlib.h>
#include <android/log.h>

namespace {
enum { Open = 1, Frame = 2, Save = 3, Load = 4, Reset = 5, Disc = 6 };
enum { MegaDrive = 1, PcEngine = 2, PlayStation = 3, Msx = 4, Apple2 = 5, Dos = 6 };
#ifdef VUVO_TEST
#define CORE_LIBRARY(name) "./" name  // beside the test program
#else
#define CORE_LIBRARY(name) name  // in this app
#endif

// The parts of libretro.h used here.
struct Geometry { unsigned w, h, maxW, maxH; float aspect; };
struct AvInfo { Geometry geometry; double fps, hz; };
struct Game { const char* path; const void* data; size_t size; const char* meta; };
struct Variable { const char *key, *value; };
enum { Rgb1555 = 0, Xrgb8888 = 1, Rgb565 = 2 };

// The page's buttons (engines.js): A B Select Start Right Left Up Down R L X Y, in bit order.
// Per core: the libretro button (its number) each of them presses, -1 = none.
// L2 and R2 follow, only for the PlayStation.
const int8_t mdPad[14] = {0, 8, 2, 3, 7, 6, 4, 5, 11, 10, 1, 9, -1, -1};   // A B mode start, C on R, Z on L, X Y
const int8_t pcePad[14] = {8, 0, 2, 3, 7, 6, 4, 5, -1, -1, -1, -1, -1, -1};  // I II select run
const int8_t msxPad[14] = {8, 0, -1, -1, 7, 6, 4, 5, -1, -1, -1, -1, -1, -1};  // the two triggers
// Many MSX games look at the keyboard only, so the pad presses keys as well (EC_* of blueMSX's InputEvent.h):
// space, -, F5, F1, the cursor keys, GRAPH on R, SHIFT on L, ESC on X, RETURN on Y.
const int8_t msxKeys[14] = {69, 0, 5, 1, 76, 73, 74, 75, 67, 53, 11, 39, 0, 0};
const int8_t applePad[14] = {8, 0, 2, 3, 7, 6, 4, 5, -1, -1, 1, 9, -1, -1};  // both buttons, ESC, RETURN; X ESC, Y RETURN
const int8_t psxPad[14] = {8, 0, 2, 3, 7, 6, 4, 5, 11, 10, 9, 1, 12, 13};  // circle cross ... R1 L1 triangle square L2 R2
const int8_t dosPad[14] = {8, 0, 2, 3, 7, 6, 4, 5, 12, 11, 9, 1, 10, 13};  // the four shoulder buttons are the keys 1 2 3 4 from left to right

// The page's keys of a PC (keyboard.js), in bit order, as libretro's RETROK_*.
const uint16_t dosKeys[] = {'0', '1', '2', '3', '4', '5', '6', '7', '8', '9',
	'a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k', 'l', 'm', 'n', 'o', 'p', 'q', 'r', 's', 't', 'u', 'v', 'w', 'x', 'y', 'z',
	282, 283, 284, 285, 286, 287, 288, 289, 290, 291, 292, 293,  // 36 F1-F12
	27, 9, 8, 13, 32, 304, 306, 308,  // 48 Esc Tab Backspace Enter Space Shift Ctrl Alt
	273, 274, 276, 275, 277, 127, 278, 279, 280, 281,  // 56 up down left right Ins Del Home End PgUp PgDn
	'-', '=', '[', ']', '\\', ';', '\'', '`', ',', '.', '/', 301,  // 66, 77 Caps Lock
	256, 257, 258, 259, 260, 261, 262, 263, 264, 265, 266, 267, 268, 269, 270, 271,  // 78 number pad 0-9 . / * - + Enter
	303, 305, 307, 300, 302};  // 94 the other Shift Ctrl Alt, Num Lock, Scroll Lock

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

struct Core {
	int id = 0, kind = 0;
	DiscControl disc{};
	int (*secondDrive)() = nullptr;
	void* so = nullptr;
	bool loaded = false;
	const int8_t* pad = nullptr;
	void (*run)();
	void (*reset)();
	void (*unloadGame)();
	void (*deinit)();
	void (*avInfo)(AvInfo*);
	size_t (*stateSize)();
	bool (*save)(void*, size_t);
	bool (*load)(const void*, size_t);
	void* (*memory)(unsigned);
	size_t (*memorySize)(unsigned);
	// The MSX and the Apple II only: a save without a fixed size (what a game wrote on its disks).
	size_t (*savesSize)();
	void (*savesGet)(void*);
	void (*savesSet)(const void*, size_t);
	// DOS only.
	void (*key)(bool, unsigned, uint32_t, uint16_t);
	void (*menu)();
	void (*list)();
	bool (*running)();
} core;

int pixels = Rgb1555;
uint8_t keys[13] = {};  // key n = bit n & 7 of byte n >> 3
uint8_t keysBefore[13] = {}, touch[5] = {};
// Optional PAD2 tail is absent on old clients and in the capture worker.
uint32_t secondPad = 0, analogPorts = 0, stickClicks = 0;
int16_t padAxes[2][6] = {};
void (*setPad)(unsigned,unsigned) = nullptr;
uint32_t buttons = 0, frames = 0, width = 0, height = 0;
double fps = 0, hz = 0;
float aspect = 0;
std::vector<uint32_t> picture;
std::vector<int16_t> sound;
std::vector<uint8_t> rom;  // some cores keep reading the buffer they were given

// The files of a PlayStation game, read through the core's file interface and nowhere else: by name
// only (a cue sheet may spell its track in other capitals), never written.
struct File { std::string name, text; int fd; int64_t size; int disc = 0; };
struct Handle { const File* file; int64_t at; std::string path; };
std::vector<File> files;
int wanted = -1;  // the disc to put in when the game runs again, -1 = none
const char* const DISCS = "game.m3u";  // the list made by start() when there are several discs

void dropFiles() {
	for (auto& f : files) if (f.fd >= 0) close(f.fd);
	files.clear();
	wanted = -1;
}
bool ends(const std::string& name, const char* list) {  // list: ".cue.chd"
	size_t dot = name.rfind('.');
	if (dot == std::string::npos) return false;
	std::string end = name.substr(dot);
	for (auto& c : end) if (c >= 'A' && c <= 'Z') c += 32;
	const char* at = strstr(list, end.c_str());
	return at && (at[end.size()] == '.' || !at[end.size()]);
}
const char* const SHEETS = ".cue.chd.pbp.ccd.mds.toc.cbn.exe";
// The core sees every disc in a folder of its own, "/2/game.bin": the discs of one game often call
// their files the same. A sheet comes first, what belongs to it behind it.
void arrange() {
	bool sheets = false;
	for (auto& f : files) sheets |= ends(f.name, SHEETS);
	int disc = 0;
	for (auto& f : files) f.disc = !sheets || ends(f.name, SHEETS) ? ++disc : disc;
}
std::string pathOf(const File& f) { return "/" + std::to_string(f.disc) + "/" + f.name; }
const File* fileAt(const char* path) {
	if (!path) return nullptr;
	const char* name = strrchr(path, '/');
	name = name ? name + 1 : path;
	if (!*name) return nullptr;
	const int disc = path[0] == '/' ? atoi(path + 1) : 0;
	const File *any = nullptr, *image = nullptr;
	int images = 0;
	for (auto& f : files) {
		const bool same = !strcasecmp(f.name.c_str(), name);
		if (same && f.disc == disc) return &f;
		if (same && !any) any = &f;
		if (f.disc == disc && ends(f.name, ".bin.img.iso")) { images++; image = &f; }
	}
	// A cue sheet often names its one image as it was called before someone renamed it.
	if (images == 1 && disc && ends(name, ".bin.img.iso")) return image;
	return any;
}
const char* vfsPath(Handle* h) { return h->path.c_str(); }
Handle* vfsOpen(const char* path, unsigned mode, unsigned) {
	const File* f = mode & 2 ? nullptr : fileAt(path);
	return f ? new Handle{f, 0, path} : nullptr;
}
int vfsClose(Handle* h) { delete h; return 0; }
int64_t vfsSize(Handle* h) { return h->file->size; }
int64_t vfsTell(Handle* h) { return h->at; }
int64_t vfsSeek(Handle* h, int64_t to, int from) {
	to += from == 1 ? h->at : from == 2 ? h->file->size : 0;
	if (to < 0) return -1;
	h->at = to;
	return 0;  // as libretro-common's own files: C code in the core tests it like fseek
}
int64_t vfsRead(Handle* h, void* out, uint64_t n) {
	const File& f = *h->file;
	if (h->at >= f.size) return 0;
	n = std::min<uint64_t>(n, f.size - h->at);
	uint64_t done = 0;
	if (f.fd < 0) { memcpy(out, f.text.data() + h->at, n); done = n; }
	else while (done < n) {
		ssize_t got = pread64(f.fd, (char*)out + done, n - done, h->at + done);
		if (got < 0 && errno == EINTR) continue;
		if (got <= 0) break;
		done += got;
	}
	if (!done && n) return -1;
	h->at += done;
	return (int64_t)done;
}
int64_t vfsWrite(Handle*, const void*, uint64_t) { return -1; }
int vfsFlush(Handle*) { return 0; }
int vfsRemove(const char*) { return -1; }
int vfsRename(const char*, const char*) { return -1; }
int64_t vfsTruncate(Handle*, int64_t) { return -1; }
int vfsStat(const char* path, int32_t* size) {
	const File* f = fileAt(path);
	if (f && size) *size = (int32_t)std::min<int64_t>(f->size, INT32_MAX);
	return f ? 1 : 0;
}
int vfsMkdir(const char*) { return -1; }
void* vfsOpenDir(const char*, bool) { return nullptr; }
bool vfsReadDir(void*) { return false; }
const char* vfsDirName(void*) { return nullptr; }
bool vfsIsDir(void*) { return false; }
int vfsCloseDir(void*) { return 0; }
// libretro.h's struct retro_vfs_interface, version 3.
const void* const vfs[] = {(void*)vfsPath, (void*)vfsOpen, (void*)vfsClose, (void*)vfsSize, (void*)vfsTell, (void*)vfsSeek,
	(void*)vfsRead, (void*)vfsWrite, (void*)vfsFlush, (void*)vfsRemove, (void*)vfsRename, (void*)vfsTruncate, (void*)vfsStat,
	(void*)vfsMkdir, (void*)vfsOpenDir, (void*)vfsReadDir, (void*)vfsDirName, (void*)vfsIsDir, (void*)vfsCloseDir};
struct VfsInfo { uint32_t version; const void* interface; };

void logLine(int level, const char* format, ...) {
	if (level < 3) return;  // errors only
	va_list args;
	va_start(args, format);
#ifdef VUVO_TEST
	vprintf(format, args);
	printf("\n");
#else
	__android_log_vprint(ANDROID_LOG_WARN, "VuvoRetroCore", format, args);
#endif
	va_end(args);
}

// VDOS bytes 5..7 index these tables. The first entry is the legacy machine.
static const char* const cards[] = {"sb16","sbpro2","sb2","none","gb","none"};
static const char* const oplModes[] = {"auto","auto","auto","opl2","cms","none"};
static const char* const midiFiles[] = {"disabled","vuvo.sf2","MT32_CONTROL.ROM","MT32_CONTROL.ROM"};
static const char* const graphics[] = {"svga","vga","ega","cga","hercules","hercules","hercules","tandy"};
static unsigned card, midiMode, displayCard, applePrefs;

bool environment(unsigned command, void* data) {
	if(command==0x20040 && core.id==Apple2){*(unsigned*)data=applePrefs;return true;}
	switch (command & 0xffff) {
	case 3: *(bool*)data = true; return true;  // a frame may repeat the last picture
	case 9: case 31: *(const char**)data = "/dev/null"; return true;  // no BIOS, no files of the core's own
	case 10: pixels = *(int*)data; return pixels >= Rgb1555 && pixels <= Rgb565;
	case 15: {
		auto* v = (Variable*)data;
		v->value = nullptr;
		if (!v->key) return false;
		if (!strcmp(v->key, "geargrafx_aspect_ratio")) v->value = "4:3 DAR";
		else if (!strcmp(v->key, "geargrafx_mb128")) v->value = "Disabled";  // a memory card shared by games
		else if (!strcmp(v->key, "pcsx_rearmed_analog_combo")) v->value = "l3+r3";
        else if (!strcmp(v->key, "pcsx_rearmed_bios")) v->value = "HLE";  // the core's own, no Sony file
		else if (!strcmp(v->key, "pcsx_rearmed_memcard1")) v->value = "libretro";  // saved with the game here
		else if (!strcmp(v->key, "pcsx_rearmed_memcard2")) v->value = "none";
		else if (!strcmp(v->key, "dosbox_pure_sblaster_type")) v->value = cards[card];
		else if (!strcmp(v->key, "dosbox_pure_sblaster_adlib_mode")) v->value = oplModes[card];
		else if (!strcmp(v->key, "dosbox_pure_midi")) v->value = midiFiles[midiMode];
		else if (!strcmp(v->key, "dosbox_pure_machine")) v->value = graphics[displayCard];
		else if (!strcmp(v->key, "dosbox_pure_hercules")) v->value = displayCard == 5 ? "amber" : displayCard == 6 ? "green" : "white";
		else if (!strcmp(v->key, "dosbox_pure_auto_mapping")) v->value = "false";  // the pad says which key each button is
		else if (!strcmp(v->key, "dosbox_pure_aspect_correction")) v->value = "true";  // 320x200 filled a 4:3 monitor
		else if (!strcmp(v->key, "dosbox_pure_mouse_input")) v->value = "pad";  // drag moves, a tap clicks, two fingers the other button
		return v->value != nullptr;
	}
	case 12: if (core.id == Dos) core.key = *(decltype(core.key)*)data; return core.id == Dos;
	case 17: *(bool*)data = false; return true;
	case 27: *(void**)data = (void*)logLine; return true;
	case 32: { auto* a = (AvInfo*)data; fps = a->fps; aspect = a->geometry.aspect; return true; }
	case 37: aspect = ((Geometry*)data)->aspect; return true;
	case 45: {
		auto* v = (VfsInfo*)data;
		if (core.id != PlayStation || v->version > 3) return false;
		v->version = 3;
		v->interface = vfs;
		return true;
	}
	case 57: *(unsigned*)data = 1; return core.id == PlayStation;
	case 58: if (core.id < PlayStation) return false; core.disc = *(DiscControl*)data; return true;
	}
	return false;
}

static bool unseenFrame = false;
void video(const void* data, unsigned w, unsigned h, size_t pitch) {
	if (unseenFrame) return;
	if (!data || !w || !h || w > 2048 || h > 1200) return;
	width = w;
	height = h;
	picture.resize((size_t)w * h);
	for (unsigned y = 0; y < h; y++) {
		uint32_t* out = &picture[(size_t)y * w];
		const uint8_t* row = (const uint8_t*)data + y * pitch;
		if (pixels == Xrgb8888) {
			const uint32_t* in = (const uint32_t*)row;
			for (unsigned x = 0; x < w; x++) {
				uint32_t v = in[x];
				out[x] = 0xff000000u | (v & 0xff00) | (v >> 16 & 0xff) | (v & 0xff) << 16;
			}
		} else {
			const uint16_t* in = (const uint16_t*)row;
			const bool wide = pixels == Rgb565;
			for (unsigned x = 0; x < w; x++) {
				uint32_t v = in[x], b = v & 31, g = wide ? v >> 5 & 63 : (v >> 5 & 31) << 1, r = wide ? v >> 11 : v >> 10 & 31;
				if (!wide) g |= g >> 5;
				out[x] = 0xff000000u | (b << 3 | b >> 2) << 16 | (g << 2 | g >> 4) << 8 | (r << 3 | r >> 2);
			}
		}
	}
}
size_t audio(const int16_t* data, size_t n) {
	if (sound.size() + n * 2 <= 8192 * 2) sound.insert(sound.end(), data, data + n * 2);
	return n;
}
void audioOne(int16_t l, int16_t r) { int16_t pair[2] = {l, r}; audio(pair, 1); }
void poll() {}
int16_t input(unsigned port, unsigned device, unsigned index, unsigned id) {
	if (core.id == Dos && !port && device == 3) {
		for (size_t i = 0; i < std::size(dosKeys); i++) if (dosKeys[i] == id) return keys[i >> 3] >> (i & 7) & 1;
		return 0;
	}
	if (core.id == Dos && !port && device == 6) {  // the fingers on the picture
		int16_t at[2];
		memcpy(at, touch + 1, 4);
		return id == 3 ? touch[0] : id == 2 ? index < touch[0] : id < 2 && !index ? at[id] : 0;
	}
	if (!port && device == 3 && id < 104) {
		int held = keys[id >> 3] >> (id & 7) & 1;
		for (int i = 0; i < 14; i++) if (core.id == Msx && buttons & 1u << i && msxKeys[i] == (int)id) held = 1;
		return held;
	}
	if (port > 1) return 0;
    if ((device & 0xff) == 5) {
        if (index < 2 && id < 2) return padAxes[port][index * 2 + id];
        if (index == 2 && (id == 12 || id == 13)) return padAxes[port][id - 8];
        return 0;
    }
    if ((device & 0xff) != 1) return 0;
	uint32_t held = core.id == PlayStation ? ((stickClicks >> (port * 2)) & 3u) << 14 : 0;
    for (int i = 0; i < 14; i++) if ((port ? secondPad : buttons) & 1u << i && core.pad[i] >= 0) held |= 1u << core.pad[i];
	// Opposite directions together (two fingers, a keyboard) were impossible on the real pad.
	if ((held & 0x30) == 0x30) held &= ~0x30u;
	if ((held & 0xc0) == 0xc0) held &= ~0xc0u;
	return id == 256 ? (int16_t)held : id < 16 ? held >> id & 1 : 0;
}

template <class T> bool find(T& out, const char* name) {
	out = (T)dlsym(core.so, name);
	return out != nullptr;
}

// A save whose memory is being packed while the game runs on.
struct { std::thread packing; std::vector<uint8_t> state, saves; bool on = false, good = false; } early;
void dropEarly() {
	if (early.packing.joinable()) early.packing.join();
	early.on = false;
}

void unload() {
    setPad = nullptr; secondPad = analogPorts = stickClicks = 0; memset(padAxes, 0, sizeof padAxes);
	wanted = -1;
	dropEarly();
	if (core.so) {
		if (core.loaded) core.unloadGame();
		if (core.deinit) core.deinit();
		if (core.id == Dos) usleep(30000);  // its own thread has said goodbye and is about to end
		dlclose(core.so);
	}
	core = Core();
	rom = std::vector<uint8_t>();
	picture = std::vector<uint32_t>();
	sound.clear();
	width = height = frames = buttons = 0;
	memset(keys, 0, sizeof(keys));
	memset(keysBefore, 0, sizeof(keysBefore));
	memset(touch, 0, sizeof(touch));
	pixels = Rgb1555;
	fps = aspect = 0;
}

// The discs in the order they came: their sheets or packed images, else the raw images.
std::vector<const File*> discs() {
	std::vector<const File*> found;
	for (const char* kinds : {SHEETS, ".bin.img.iso.mdf"}) {
		for (auto& f : files) if (f.fd >= 0 && ends(f.name, kinds)) found.push_back(&f);
		if (!found.empty()) break;
	}
	if (found.size() > 8) found.resize(8);
	return found;
}

std::vector<uint8_t> dosSaves;  // given to the next DOS game that starts

bool startCore(int id, int kind, const uint8_t* data, size_t size, unsigned first) {
	unload();
	const char* path;
	std::string disc, start;
	core.id = id;
	core.kind = kind;
	switch (id) {
	case PlayStation: {
		files.erase(std::remove_if(files.begin(), files.end(), [](const File& f) { return f.fd < 0; }), files.end());
		arrange();
		auto found = discs();
		if (found.empty()) return false;
		disc = pathOf(*found[0]);
		if (found.size() > 1) {
			std::string list;
			for (auto* f : found) list += pathOf(*f) + "\n";
			if (first < found.size()) start = pathOf(*found[first]);
			disc = std::string("/") + DISCS;
			files.push_back({DISCS, list, -1, (int64_t)list.size()});
		} else start = disc;
		core.so = dlopen(CORE_LIBRARY("libvuvopsx.so"), RTLD_NOW | RTLD_LOCAL);
		core.pad = psxPad;
		path = disc.c_str();
		break;
	}
	case MegaDrive: core.so = dlopen(CORE_LIBRARY("libvuvomd.so"), RTLD_NOW | RTLD_LOCAL); core.pad = mdPad; path = "game.md"; break;
	case PcEngine: core.so = dlopen(CORE_LIBRARY("libvuvopce.so"), RTLD_NOW | RTLD_LOCAL); core.pad = pcePad; path = kind == 1 ? "game.sgx" : "game.pce"; break;
	case Msx: core.so = dlopen(CORE_LIBRARY("libvuvomsx.so"), RTLD_NOW | RTLD_LOCAL); core.pad = msxPad; path = "game.vmsx"; break;
	case Apple2: core.so = dlopen(CORE_LIBRARY("libvuvoapple.so"), RTLD_NOW | RTLD_LOCAL); core.pad = applePad; path = "game.vap2"; break;
	case Dos: core.so = dlopen(CORE_LIBRARY("libvuvodos.so"), RTLD_NOW | RTLD_LOCAL); core.pad = dosPad; path = "/vuvo.game/game.zip"; break;
	default: return false;
	}
	if (!core.so) { logLine(3, "core %d: %s", id, dlerror()); return false; }
	void (*setEnvironment)(bool (*)(unsigned, void*));
	void (*setVideo)(void (*)(const void*, unsigned, unsigned, size_t));
	void (*setAudio)(size_t (*)(const int16_t*, size_t));
	void (*setAudioOne)(void (*)(int16_t, int16_t));
	void (*setPoll)(void (*)());
	void (*setInput)(int16_t (*)(unsigned, unsigned, unsigned, unsigned));
	void (*init)();
	bool (*loadGame)(const Game*);
	if (!find(setEnvironment, "retro_set_environment") || !find(setVideo, "retro_set_video_refresh") ||
			!find(setAudio, "retro_set_audio_sample_batch") || !find(setAudioOne, "retro_set_audio_sample") ||
			!find(setPoll, "retro_set_input_poll") || !find(setInput, "retro_set_input_state") ||
			!find(init, "retro_init") || !find(loadGame, "retro_load_game") || !find(core.run, "retro_run") ||
			!find(core.reset, "retro_reset") || !find(core.unloadGame, "retro_unload_game") ||
			!find(core.avInfo, "retro_get_system_av_info") || !find(core.stateSize, "retro_serialize_size") ||
			!find(core.save, "retro_serialize") || !find(core.load, "retro_unserialize") ||
			!find(core.memory, "retro_get_memory_data") || !find(core.memorySize, "retro_get_memory_size")) return false;
	if (id == Apple2 && !find(core.secondDrive, "vuvo_drive2")) return false;
	if (id >= Msx && (!find(core.savesSize, "vuvo_saves_size") || !find(core.savesGet, "vuvo_saves_get") || !find(core.savesSet, "vuvo_saves_set"))) return false;
	if (id == Dos) {
		void (*give)(int, int64_t, const char*);
		const File* zip = nullptr;
		for (auto& f : files) if (f.fd >= 0 && !zip) zip = &f;
		if (!zip || size < 8 || memcmp(data, "VDOS", 4) || !find(give, "vuvo_game") || !find(core.menu, "vuvo_menu") || !find(core.list, "vuvo_list") || !find(core.running, "vuvo_running")) return false;
		void (*attach)(unsigned,int,int64_t);
		if (!find(attach,"vuvo_midi") || data[5] >= std::size(cards) || data[6] >= std::size(midiFiles) || data[7] >= std::size(graphics)) return false;
		card = data[5]; midiMode = data[6]; displayCard = data[7];
		const File* extras[3] = {};
		for (auto& f : files) if (&f != zip && f.fd >= 0) {
			if (ends(f.name,".sf2")) extras[0] = &f;
			else if (midiMode >= 2 && ends(f.name,".rom")) {
				// DOSBox opens the same virtual names for both pairs. Match the actual
				// descriptors by model, since the two control ROMs can have equal sizes.
				const char* base = f.name.c_str() + (f.name.find_last_of('/') + 1);
				if (strncasecmp(base, midiMode == 3 ? "cm" : "mt", 2)) continue;
				if (f.size == 65536 || f.size == 131072) extras[1] = &f;
				if (f.size == (midiMode == 3 ? 1048576 : 524288)) extras[2] = &f;
			}
		}
		if ((midiMode == 1 && !extras[0]) || (midiMode >= 2 && (!extras[1] || !extras[2]))) return false;
		for (unsigned i=0; i<3; i++) attach(i, extras[i] ? extras[i]->fd : -1, extras[i] ? extras[i]->size : 0);
		give(zip->fd, zip->size, std::string((const char*)data + 8, size - 8).c_str());
		if (data[4]) core.menu();
		core.savesSet(dosSaves.data(), dosSaves.size());
	}
	setEnvironment(environment);
	setVideo(video);
	setAudio(audio);
	setAudioOne(audioOne);
	setPoll(poll);
	setInput(input);
	init();
	find(core.deinit, "retro_deinit");
	if (id == PlayStation) {
		if (first && (!core.disc.setFirst || !core.disc.setFirst(first, start.c_str()))) return false;
		Game game{path, nullptr, 0, nullptr};
		core.loaded = loadGame(&game);
        find(setPad, "retro_set_controller_port_device");
		return core.loaded && core.disc.index && core.disc.index() == first;
	}
	rom.assign(data, data + size);
	Game game{path, rom.data(), rom.size(), nullptr};
	return core.loaded = loadGame(&game);
}
// Also used while loading: the pictures after it need the speed and the shape as well.
bool start(int id, int kind, const uint8_t* data, size_t size, unsigned first = 0) {
	if (!startCore(id, kind, data, size, first)) return false;
	AvInfo av{};
	core.avInfo(&av);
	fps = av.fps;
	aspect = av.geometry.aspect;
	hz = av.hz;
	return fps > 20 && fps < 100 && hz > 4000 && hz < 192000;
}

void put32(std::vector<uint8_t>& b, size_t at, uint32_t v) { memcpy(&b[at], &v, 4); }
uint32_t get32(const uint8_t* p) { uint32_t v; memcpy(&v, p, 4); return v; }
std::vector<uint8_t> reply(size_t payload) { return std::vector<uint8_t>(4 + payload, 0); }
std::vector<uint8_t> fail() { auto r = reply(0); r[0] = 1; return r; }
uint8_t* battery(size_t& size) {
	if (core.savesSize) {
		static std::vector<uint8_t> saves;
		saves.resize(size = core.savesSize());
		if (size) core.savesGet(saves.data());
		return saves.data();
	}
	size = core.memorySize(0);
	void* at = size && size <= 0x200000 ? core.memory(0) : nullptr;
	if (!at) size = 0;
	return (uint8_t*)at;
}

// The keys that changed go to the PC one by one, as from a real keyboard.
void press() {
	if (!core.key) return;
	for (size_t i = 0; i < std::size(dosKeys); i++) {
		const bool now = keys[i >> 3] >> (i & 7) & 1, before = keysBefore[i >> 3] >> (i & 7) & 1;
		if (now != before) core.key(now, dosKeys[i], 0, 0);
	}
	memcpy(keysBefore, keys, sizeof(keys));
}
const uint32_t DOS_STATE = 0x10000000, DOS_PACKED = 0x4000000;  // the most that Load takes
// "VDST", the length of the state and the packed state; a length of 0 says that no program ran.
// Both answer false when the state could not be taken: then nothing is saved at all.
bool dosMemory(std::vector<uint64_t>& raw) {  // raw empty: no program runs
	raw.clear();
	if (!core.running()) return true;
	const size_t size = core.stateSize();
	if (!size || size > DOS_STATE - 8) return false;
	raw.resize(size / 8 + 1);
	return core.save(raw.data(), raw.size() * 8);
}
bool dosPack(const std::vector<uint64_t>& raw, std::vector<uint8_t>& out) {
	out.assign(8, 0);
	memcpy(&out[0], "VDST", 4);
	if (raw.empty()) return true;
	uLongf size = raw.size() * 8, packed = compressBound(size);
	out.resize(8 + packed);
	if (compress2(&out[8], &packed, (const Bytef*)raw.data(), size, 1) != Z_OK || packed > DOS_PACKED - 8) return false;
	put32(out, 4, (uint32_t)size);
	out.resize(8 + packed);
	return true;
}
std::vector<uint8_t> dosReply(const std::vector<uint8_t>& state, const std::vector<uint8_t>& saves) {
	auto r = reply(8);
	put32(r, 4, (uint32_t)state.size());
	put32(r, 8, (uint32_t)saves.size());
	r.insert(r.end(), state.begin(), state.end());
	r.insert(r.end(), saves.begin(), saves.end());
	return r;
}
bool dosLoad(const uint8_t* state, size_t size, const uint8_t* saved, size_t savedSize) {
	if (size < 8 || memcmp(state, "VDST", 4)) return false;
	const uint32_t length = get32(state + 4);
	if (length > DOS_STATE) return false;
	std::vector<uint64_t> raw(length / 8 + 1, 0);
	uLongf got = raw.size() * 8;
	if ((length && uncompress((Bytef*)raw.data(), &got, state + 8, size - 8) != Z_OK)) return false;
	const std::vector<uint8_t> game(rom);
	const int kind = core.kind;
	dosSaves.assign(saved, saved + savedSize);
	const bool ok = start(Dos, kind, game.data(), game.size());
	dosSaves = std::vector<uint8_t>();
	if (!ok || !length) return ok;
	buttons = 0;
	for (int i = 0; i < 900 && !core.running(); i++) { core.run(); sound.clear(); }
	for (int i = 0; i < 3; i++) { core.run(); sound.clear(); }
	return core.running() && core.load(raw.data(), got);
}

std::vector<uint8_t> handle(const uint8_t* q, size_t n) {
	if (n < 4) return fail();
	const uint8_t* p = q + 4;
	size_t len = n - 4;
	if (q[0] != Open && !core.loaded) return fail();
	switch (q[0]) {
	case Open: {
		if (len < (q[1] == PlayStation ? 1 : q[1] == Dos ? 8 : 512) || len > 0x2000000 || !start(q[1], q[2], p, len)) { unload(); return fail(); }
		size_t state = core.id == Dos ? 1 : core.stateSize(), saved;
		battery(saved);
		if (!state) { unload(); return fail(); }
		auto r = reply(12);
		put32(r, 4, (uint32_t)state);
		put32(r, 8, (uint32_t)saved);
		put32(r, 12, (uint32_t)lround(hz));
		return r;
	}
	case Frame: {
		if (len < 4) return fail();
		buttons = get32(p);
		if(core.id==Apple2)applePrefs=q[2]&127;
        secondPad = stickClicks = 0;
        uint32_t ports = 0;
        memset(padAxes, 0, sizeof padAxes);
        if ((len == 40 || len == 53 || len == 58) && get32(p + len - 36) == 0x32444150) {
            len -= 36;
            secondPad = get32(p + len + 4) & 0x3fff;
            const uint32_t flags = get32(p + len + 8);
            ports = flags & 3;
            stickClicks = (flags >> 2) & 15;
            memcpy(padAxes, p + len + 12, sizeof padAxes);
        }
        if (core.id == PlayStation && setPad && ports != analogPorts) {
            // pcsx_rearmed frontend/libretro.c: RETRO_DEVICE_SUBCLASS(ANALOG,1).
            for (unsigned i=0; i<2; ++i) if ((ports ^ analogPorts) & (1u<<i))
                setPad(i, ports & (1u<<i) ? 0x205u : 1u);
            analogPorts = ports;
        }
		if (len >= 4 + sizeof(keys)) memcpy(keys, p + 4, sizeof(keys)); else memset(keys, 0, sizeof(keys));
		if (len >= 4 + sizeof(keys) + sizeof(touch)) memcpy(touch, p + 4 + sizeof(keys), sizeof(touch)); else memset(touch, 0, sizeof(touch));
		if (core.id == Dos) { press(); core.running(); }
		sound.clear();
		// The lid opens, the disc changes, the lid closes two seconds of real time later (the core's own
		// timing). Only now, with the game running: in a paused game nobody would see the lid open.
		if (wanted >= 0) {
			core.disc.eject(true);
			core.disc.setIndex(wanted);
			core.disc.eject(false);
			wanted = -1;
		}
		unseenFrame = q[1] != 0;
		for (int unseen = q[1]; unseen > 0; unseen--) { core.run(); frames++; sound.clear(); }
		unseenFrame = false;
		core.run();
		frames++;
		size_t pairs = std::min<size_t>(sound.size() / 2, 4096);
		if (picture.empty()) { width = 320; height = 224; picture.assign((size_t)width * height, 0xff000000u); }
		auto r = reply(24 + picture.size() * 4 + pairs * 4);
		if (core.id == Dos && q[1] && !core.running()) r[1] = 2; // check only: no program yet
		float shape = core.id == Dos ? 4.0f / 3 : aspect > 0.5f && aspect < 3 ? aspect : (float)width / height;
		uint16_t a = (uint16_t)lroundf(shape * 10000);
		memcpy(&r[2], &a, 2);
		put32(r, 4, width);
		put32(r, 8, height);
		put32(r, 12, (uint32_t)pairs);
		// These put in the disk a game waits for by themselves, so every picture tells which one is in.
		const uint32_t in = core.id >= Msx && core.disc.count && core.disc.count() ? core.disc.index() + 1 : 0;
		put32(r, 16, (frames & 0xffffff) | in << 24);
		memcpy(&r[20], &fps, 8);
		memcpy(&r[28], picture.data(), picture.size() * 4);
		if (pairs) memcpy(&r[28 + picture.size() * 4], sound.data(), pairs * 4);
		return r;
	}
	case Save: {
		if (core.id == Dos) {
			// Packing 16 MB takes up to 0.4 s on a small phone. Byte 1: 1 = take the memory now and pack it
			// beside the running game, 2 = the save taken so, 0 = one of this moment.
			if (q[1] == 2 && early.on) {
				early.packing.join();
				early.on = false;
				const auto state = std::move(early.state), saves = std::move(early.saves);
				early.state.clear(); early.saves.clear();
				return early.good ? dosReply(state, saves) : fail();
			}
			size_t m;
			const uint8_t* at = battery(m);
			const std::vector<uint8_t> saves(at, at + m);
			std::vector<uint64_t> raw;
			// What was taken before is older than this one: it must never be saved over it.
			dropEarly();
			if (!dosMemory(raw)) return fail();
			if (q[1] != 1) {
				std::vector<uint8_t> state;
				return dosPack(raw, state) ? dosReply(state, saves) : fail();
			}
			early.saves = saves;
			early.on = true;
			early.good = false;
			early.packing = std::thread([](const std::vector<uint64_t> raw) {
				try { early.good = dosPack(raw, early.state); } catch (const std::exception&) { early.good = false; }
			}, std::move(raw));
			return reply(0);
		}
		size_t s = core.stateSize(), m, extra = core.id == PlayStation ? 8 : 0;
		const uint8_t* ram = battery(m);
		auto r = reply(8 + s + extra + m);
		put32(r, 4, (uint32_t)(s + extra));
		put32(r, 8, (uint32_t)m);
		// The state goes through a buffer of its own: cores write it as aligned machine words.
		std::vector<uint64_t> state(s / 8 + 1, 0);
		if (!core.save(state.data(), s)) return fail();
		memcpy(&r[12], state.data(), s);
		// The PlayStation state does not say which disc was in the drive.
		if (extra) { memcpy(&r[12 + s], "DISC", 4); put32(r, 16 + s, core.disc.index() | (wanted + 1) << 16); s += extra; }
		if (m) memcpy(&r[12 + s], ram, m);
		return r;
	}
	case Load: {
		// A hardware change boots the new machine with the game's files, never the old CPU state.
		if (q[1] == 1 && core.id >= Msx) {
			if (core.id == Dos) {
				const uint8_t empty[] = {'V','D','S','T',0,0,0,0};
				return dosLoad(empty,sizeof(empty),p,len) ? reply(0) : fail();
			}
			core.savesSet(p,len);
			return reply(0);
		}
		if (len < 4) return fail();
		size_t s = get32(p), m;
		if (!s || s > len - 4 || s > (core.id == Dos ? DOS_PACKED : 0x1000000)) return fail();
		dropEarly();
		const uint8_t* saved = p + 4 + s;
		const size_t savedSize = len - 4 - s;
		if (core.id == Dos) {
			if (dosLoad(p + 4, s, saved, savedSize)) return reply(0);
			unload();
			return fail();
		}
		int next = -1;
		if (core.id == PlayStation) {
			if (s <= 8 || memcmp(p + s - 4, "DISC", 4)) return fail();
			unsigned disc = get32(p + s);
			next = (int)(disc >> 16) - 1;
			disc &= 0xffff;
			s -= 8;
			// Started again with that disc in the drive: a change would show the game an open lid.
			if (disc != core.disc.index() && (disc >= core.disc.count() || !start(core.id, core.kind, nullptr, 0, disc))) { unload(); return fail(); }
		}
		if (core.savesSet) core.savesSet(saved, savedSize);
		else {
			uint8_t* ram = battery(m);
			m = std::min(m, savedSize);
			if (m) memcpy(ram, saved, m);
		}
		// One frame first: BlastEm takes the battery over and builds its machine in it.
		buttons = 0;
		core.run();
		std::vector<uint64_t> state(std::max(s, core.stateSize()) / 8 + 1, 0);
		memcpy(state.data(), p + 4, s);
		if (!core.load(state.data(), s)) { unload(); return fail(); }
		wanted = core.id == PlayStation && next < (int)core.disc.count() ? next : -1;
		return reply(0);
	}
	case Reset:
		dropEarly();
		if (q[1] && core.list) core.list(); else core.reset();
		return reply(0);
	case Disc: {
		if (len < 4) return fail();
		const bool has = core.disc.count;
		uint32_t to = get32(p), count = has ? core.disc.count() : 0;
		if (to != 0xffffffffu) {
			if (to >= count && !(core.id == Apple2 && to >= 256 && to - 256 < count)) return fail();
			dropEarly();
			if (core.id == PlayStation) wanted = to == core.disc.index() ? -1 : (int)to;
			else if (core.id == Dos) { core.disc.eject(true); core.disc.setIndex(to); core.disc.eject(false); }
			else if (!core.disc.setIndex(to)) return fail();
		}
		auto r = reply(core.id == Apple2 ? 12 : 8);
		if (core.id == Apple2) put32(r, 12, core.secondDrive());
		put32(r, 4, count);
		put32(r, 8, !has ? 0 : wanted >= 0 ? wanted : core.disc.index());
		return r;
	}
	}
	return fail();
}
}  // namespace

#ifndef VUVO_TEST
#include "frame-buffer.h"
extern "C" JNIEXPORT jbyteArray JNICALL
Java_com_gnsoftech_vuvoretro_engine_NativeCores_call(JNIEnv* env, jclass, jbyteArray request, jobjectArray spare, jbyteArray sent) {
	jsize n = request ? env->GetArrayLength(request) : 0;
	std::vector<uint8_t> q(n);
	if (n) env->GetByteArrayRegion(request, 0, n, (jbyte*)q.data());
	std::vector<uint8_t> r;
	// No memory for one answer is a request that failed, not the end of the app.
	try { r = handle(q.data(), q.size()); } catch (const std::exception&) { r = {1, 0, 0, 0}; }
	jbyteArray out = frameBuffer(env, n && q[0] == Frame, (jsize)r.size(), spare, sent);
	if (out) env->SetByteArrayRegion(out, 0, (jsize)r.size(), (const jbyte*)r.data());
	return out;
}

extern "C" JNIEXPORT void JNICALL
Java_com_gnsoftech_vuvoretro_engine_NativeCores_unload(JNIEnv*, jclass) {
	unload();
	dropFiles();
}

// The open files of the PlayStation or DOS game that the next Open starts; they are closed here.
extern "C" JNIEXPORT void JNICALL
Java_com_gnsoftech_vuvoretro_engine_NativeCores_files(JNIEnv* env, jclass, jobjectArray names, jintArray fds) {
	unload();
	dropFiles();
	jsize n = env->GetArrayLength(fds);
	std::vector<jint> open(n);
	if (n) env->GetIntArrayRegion(fds, 0, n, open.data());
	for (jsize i = 0; i < n; i++) {
		auto name = (jstring)env->GetObjectArrayElement(names, i);
		const char* text = name ? env->GetStringUTFChars(name, nullptr) : nullptr;
		files.push_back({text ? text : "", "", open[i], (int64_t)lseek64(open[i], 0, SEEK_END)});
		if (text) env->ReleaseStringUTFChars(name, text);
		if (name) env->DeleteLocalRef(name);
	}
}
#endif
