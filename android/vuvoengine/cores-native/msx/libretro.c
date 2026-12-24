/* VuvoRetro Engine: blueMSX as a libretro core for one MSX game held in memory.
 * Copyright (C) 2026 GNSOFTECH. GPL-3.0-or-later.
 *
 * Follows the order in which blueMSX's own libretro.c and Emulator.c start the machine (GPL-2.0-or-later,
 * Copyright (C) 2003-2006 Daniel Vik and the libretro authors); written anew without their menus,
 * settings, files and on-screen keyboard. The content is the block that parts.c describes. Keyboard:
 * RETRO_DEVICE_KEYBOARD asked with blueMSX's own key numbers (EC_* of InputEvent.h, 1-99). */
#include "media.h"
#include "Machine.h"
#include "Board.h"
#include "AudioMixer.h"
#include "FrameBuffer.h"
#include "InputEvent.h"
#include "JoystickPort.h"
#include "Properties.h"
#include "R800.h"
#include "SaveState.h"
#include "Switches.h"
#include "VDP.h"
#include "start.h"
#include <stdbool.h>
#include <stdlib.h>
#include <string.h>

#define API __attribute__((visibility("default")))
int machineChoose(Machine* m);
UInt32 machineBuilt(void);
extern BoardInfo boardInfo;

/* The parts of libretro.h used here. */
struct Game { const char* path; const void* data; size_t size; const char* meta; };
struct Geometry { unsigned w, h, maxW, maxH; float aspect; };
struct AvInfo { struct Geometry geometry; double fps, hz; };
struct SystemInfo { const char *name, *version, *extensions; bool fullPath, blockExtract; };
struct DiscControl {
	bool (*eject)(bool);
	bool (*ejected)(void);
	unsigned (*index)(void);
	bool (*setIndex)(unsigned);
	unsigned (*count)(void);
	bool (*replace)(unsigned, const struct Game*);
	bool (*add)(void);
	bool (*setFirst)(unsigned, const char*);
	bool (*path)(unsigned, char*, size_t);
	bool (*label)(unsigned, char*, size_t);
};
static bool (*ask)(unsigned, void*);
static void (*show)(const void*, unsigned, unsigned, size_t);
static size_t (*play)(const int16_t*, size_t);
static void (*poll)(void);
static int16_t (*held)(unsigned, unsigned, unsigned, unsigned);

/* The picture: 240 lines of 272 dots, or 544 in the modes of 512. The 212 in the middle are shown,
 * without the border at the sides. */
enum { ROOM = 640, LINES = 240, SIDE = 8, TOP = 14, SHOWN = 212, WIDTH = 256 };
static UInt16 dots[LINES * 2][ROOM], out[SHOWN][WIDTH * 2];
static UInt8 wide[LINES * 2];
static int scanline, rate, running;
static Machine machine;
static BoardDeviceInfo devices;
static Mixer* mixer;
static Properties settings;

Pixel* frameBufferGetLine(FrameBuffer* f, int y) { (void)f; return dots[y >= 0 && y < LINES * 2 ? y : 0]; }
FrameBuffer* frameBufferGetDrawFrame(void) { return dots; }
FrameBuffer* frameBufferFlipDrawFrame(void) { return dots; }
void frameBufferSetScanline(int y) { scanline = y; }
int frameBufferGetScanline(void) { return scanline; }
FrameBufferData* frameBufferDataCreate(int w, int h, int zoom) { (void)w; (void)h; (void)zoom; return (FrameBufferData*)dots; }
void frameBufferDataDestroy(FrameBufferData* f) { (void)f; }
FrameBufferData* frameBufferGetActive(void) { return (FrameBufferData*)dots; }
void frameBufferSetActive(FrameBufferData* f) { (void)f; }
void frameBufferSetMixMode(FrameBufferMixMode mode, FrameBufferMixMode mask) { (void)mode; (void)mask; }
void frameBufferClearDeinterlace(void) {}
void frameBufferSetInterlace(FrameBuffer* f, int v) { (void)f; (void)v; }
void frameBufferSetLineCount(FrameBuffer* f, int v) { (void)f; (void)v; }
int frameBufferGetLineCount(FrameBuffer* f) { (void)f; return LINES; }
int frameBufferGetMaxWidth(FrameBuffer* f) { (void)f; return ROOM; }
int frameBufferGetDoubleWidth(FrameBuffer* f, int y) { (void)f; return wide[y >= 0 && y < LINES * 2 ? y : 0]; }
void frameBufferSetDoubleWidth(FrameBuffer* f, int y, int v) { (void)f; wide[y >= 0 && y < LINES * 2 ? y : 0] = (UInt8)v; }
/* Every line is drawn again in the next frame. */
void frameBufferSaveState(void) {}
void frameBufferLoadState(void) {}
void RefreshScreen(int mode) { (void)mode; }
Properties* propGetGlobalProperties(void) { return &settings; }

static void sendPicture(void) {
	int y, x, big = 0;
	for (y = 0; y < SHOWN; y++) big |= wide[y + TOP];
	for (y = 0; y < SHOWN; y++) {
		const UInt16* from = dots[y + TOP];
		if (!big) memcpy(out[y], from + SIDE, WIDTH * 2);
		else if (wide[y + TOP]) memcpy(out[y], from + 2 * SIDE, WIDTH * 4);
		else for (x = 0; x < WIDTH; x++) out[y][2 * x] = out[y][2 * x + 1] = from[SIDE + x];
	}
	show(out, big ? 2 * WIDTH : WIDTH, SHOWN, sizeof(out[0]));
}

static bool eject(bool open) { (void)open; return true; }
static bool ejected(void) { return false; }
static unsigned discIndex(void) { return disksIndex(); }
static bool discSet(unsigned i) { disksInsert(i); return true; }
static unsigned discCount(void) { return disksCount(); }
static bool no2(unsigned i, const struct Game* g) { (void)i; (void)g; return false; }
static bool no(void) { return false; }

API unsigned retro_api_version(void) { return 1; }
API void retro_set_environment(bool (*f)(unsigned, void*)) { ask = f; }
API void retro_set_video_refresh(void (*f)(const void*, unsigned, unsigned, size_t)) { show = f; }
API void retro_set_audio_sample(void (*f)(int16_t, int16_t)) { (void)f; }
API void retro_set_audio_sample_batch(size_t (*f)(const int16_t*, size_t)) { play = f; }
API void retro_set_input_poll(void (*f)(void)) { poll = f; }
API void retro_set_input_state(int16_t (*f)(unsigned, unsigned, unsigned, unsigned)) { held = f; }
API void retro_init(void) {}
API void retro_deinit(void) {}
API void retro_get_system_info(struct SystemInfo* s) {
	memset(s, 0, sizeof(*s));
	s->name = "blueMSX for VuvoRetro";
	s->version = "75de53a";
	s->extensions = "vmsx";
}
API void retro_get_system_av_info(struct AvInfo* a) {
	const struct Geometry g = {WIDTH, SHOWN, 2 * WIDTH, SHOWN, WIDTH * 8.0f / 7 / SHOWN};
	a->geometry = g;
	a->fps = (double)boardFrequency() / (1368 * (rate == 50 ? 313 : 262));
	a->hz = AUDIO_SAMPLERATE;
}

API void retro_unload_game(void) {
	if (running) { boardEnd(); mixerDestroy(mixer); }
	running = 0;
	disksClose();
	partsDrop();
	storeClear();
	batteryForget();
}
/* The first disk as it came, for start.h. */
static int firstDisk(int sector, UInt8* to) {
	const Part* p = partOf(PART_DISK, 0);
	if (!p || sector < 0 || (sector + 1) * SECTOR > p->size) return 0;
	memcpy(to, p->data + sector * SECTOR, SECTOR);
	return 1;
}
void diskWasRead(void) { startRead(); }

API bool retro_load_game(const struct Game* game) {
	static const struct { int type, volume; } volumes[] = {{MIXER_CHANNEL_PSG, 100}, {MIXER_CHANNEL_SCC, 100},
		{MIXER_CHANNEL_MSXAUDIO, 95}, {MIXER_CHANNEL_MOONSOUND, 95}, {MIXER_CHANNEL_MSXMUSIC, 95}, {MIXER_CHANNEL_KEYBOARD, 65}, {MIXER_CHANNEL_PCM, 95}};
	struct DiscControl drive = {eject, ejected, discIndex, discSet, discCount, no2, no};
	int format = 2, i;
	if (!game || !game->data || !ask(10, &format)) return false;
	partsTake(game->data, game->size);
	if (!partOf(PART_GAME, 0) && !partOf(PART_DISK, 0)) return false;
	if (partOf(PART_DISK, 0) && !disksOpen()) return false;
	if (!machineChoose(&machine)) return false;
	ask(58, &drive);
	settings.keyboard.enableKeyboardQuirk = 1;

	mixer = mixerCreate();
	mixerSetStereo(mixer, 1);
	for (i = 0; i < MIXER_CHANNEL_TYPE_COUNT; i++) mixerEnableChannelType(mixer, i, 0);
	for (i = 0; i < (int)(sizeof(volumes) / sizeof(volumes[0])); i++) {
		mixerSetChannelTypeVolume(mixer, volumes[i].type, volumes[i].volume);
		mixerSetChannelTypePan(mixer, volumes[i].type, 50);
		mixerEnableChannelType(mixer, volumes[i].type, 1);
	}
	mixerSetMasterVolume(mixer, 75);
	mixerEnableMaster(mixer, 1);
	joystickPortSetType(0, JOYSTICK_PORT_JOYSTICK);
	joystickPortSetType(1, JOYSTICK_PORT_JOYSTICK);
	boardSetMachine(&machine);
	boardSetFdcTimingEnable(0);  /* as fast as the MSX takes it: nobody misses waiting for a disk */
	boardSetYm2413Enable(1);
	boardSetVideoAutodetect(0);
	inputEventReset();
	switchSetFront(0);
	switchSetPause(0);
	switchSetAudio(0);
	running = boardRun(&machine, &devices, mixer, NULL, 3579545, 0, 0, NULL);
	rate = 60;
	memset(&start, 0, sizeof(start));
	if (running) { startLook(firstDisk, partsTwo()); startPower(); }
	return running;
}

API void retro_run(void) {
	/* Right Left Down Up, button 1 and 2, by libretro's numbers. */
	static const struct { int key, pad; } joystick[] = {{EC_JOY1_UP, 4}, {EC_JOY1_DOWN, 5}, {EC_JOY1_LEFT, 6}, {EC_JOY1_RIGHT, 7},
		{EC_JOY1_BUTTON1, 8}, {EC_JOY1_BUTTON2, 0}};
	UInt32 n;
	Int16* sound;
	int i;
	poll();
	for (i = 0; i < 6; i++) eventMap[joystick[i].key] = held(0, 1, 0, joystick[i].pad) ? 1 : 0;
	for (i = 1; i < 100; i++) eventMap[i] = held(0, 3, 0, i) ? 1 : 0;
	if (startAgain()) { boardReset(); startPower(); }
	if (startTick(((R800*)boardInfo.cpuRef)->regs.PC.W)) eventMap[EC_CTRL] = 1;
	((R800*)boardInfo.cpuRef)->terminate = 0;
	boardInfo.run(boardInfo.cpuRef);
	disksTick();
	mixerSync(mixer);
	sound = mixerGetBuffer(mixer, &n);
	if (n) play(sound, n / 2);
	sendPicture();
	i = vdpGetRefreshRate();
	if (i != rate) {
		struct AvInfo a;
		rate = i;
		retro_get_system_av_info(&a);
		ask(32, &a);
	}
}
API void retro_reset(void) { boardReset(); startPower(); }

/* A state: "VMX1", size of the machine's part, disk in the drive (and what
 * the machine was built of, from bit 8), the machine, then the saves: a disk
 * goes back to what it was as well. */
static size_t machinePart(void) {
	boardSaveState("state", 0);
	return storeSize();
}
API size_t retro_serialize_size(void) { return 12 + machinePart() + savesSize(); }
API bool retro_serialize(void* to, size_t size) {
	UInt8* o = to;
	const UInt32 part = (UInt32)machinePart(), disk = disksIndex() | machineBuilt() << 8;
	const size_t saves = savesSize();
	const bool fits = size >= 12 + part + saves;
	if (fits) {
		memcpy(o, "VMX1", 4);
		memcpy(o + 4, &part, 4);
		memcpy(o + 8, &disk, 4);
		storeWrite(o + 12);
		savesGet(o + 12 + part);
	}
	storeClear();
	return fits;
}
API bool retro_unserialize(const void* from, size_t size) {
	const UInt8* in = from;
	UInt32 part, disk;
	if (size < 12 || memcmp(in, "VMX1", 4)) return false;
	memcpy(&part, in + 4, 4);
	memcpy(&disk, in + 8, 4);
	if (disk >> 8 != machineBuilt()) return false;
	disk &= 0xff;
	if (part > size - 12 || !storeRead(in + 12, part)) return false;
	saveStateCreateForRead("state");
	boardInfo.loadState();
	boardOnLoadState();
	startDone();
	storeClear();
	savesSet(in + 12 + part, size - 12 - part);
	if (disksCount()) disksInsert(disk);
	return true;
}
/* The save of the game has no fixed place or size, so it is asked for and given with these. */
API size_t vuvo_saves_size(void) { return savesSize(); }
API void vuvo_saves_get(void* to) { savesGet(to); }
API void vuvo_saves_set(const void* from, size_t size) { savesSet(from, size); }
API void* retro_get_memory_data(unsigned id) { return id == 2 ? g_mainRam : NULL; }
API size_t retro_get_memory_size(unsigned id) { return id == 2 ? g_mainRamSize : 0; }
