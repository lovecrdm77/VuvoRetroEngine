/* VuvoRetro Engine: blueMSX's YM2413 (FM-PAC, MSX-MUSIC) played by emu2413.
 * Copyright (C) 2026 GNSOFTECH. GPL-3.0-or-later. emu2413: MIT, (c) Mitsutaka Okazaki. */
#include "YM2413.h"
#include "Board.h"
#include "SaveState.h"
#include "emu2413.h"
#include <stdlib.h>
#include <string.h>

struct YM_2413 {
	Mixer* mixer;
	Int32 handle;
	OPLL* chip;
	UInt8 address;
	Int32 out[AUDIO_MONO_BUFFER_SIZE];
};

static Int32* play(void* ref, UInt32 count) {
	YM_2413* y = ref;
	UInt32 i;
	for (i = 0; i < count; i++) y->out[i] = OPLL_calc(y->chip) * VUVO_OPLL_GAIN;
	return y->out;
}
static void setRate(void* ref, UInt32 rate) { OPLL_setRate(((YM_2413*)ref)->chip, rate); }

YM_2413* ym2413Create(Mixer* mixer) {
	YM_2413* y = calloc(1, sizeof(*y));
	y->mixer = mixer;
	y->chip = OPLL_new(3579545, mixerGetSampleRate(mixer));
	OPLL_reset(y->chip);
	y->handle = mixerRegisterChannel(mixer, MIXER_CHANNEL_MSXMUSIC, 0, play, setRate, y);
	return y;
}
void ym2413Destroy(YM_2413* y) {
	mixerUnregisterChannel(y->mixer, y->handle);
	OPLL_delete(y->chip);
	free(y);
}
void ym2413Reset(YM_2413* y) { OPLL_reset(y->chip); y->address = 0; }
void ym2413WriteAddress(YM_2413* y, UInt8 address) { y->address = address & 0x3f; }
void ym2413WriteData(YM_2413* y, UInt8 data) {
	mixerSync(y->mixer);
	OPLL_writeReg(y->chip, y->address, data);
}
void ym2413SaveState(YM_2413* y) {
	SaveState* s = saveStateOpenForWrite("vuvoOpll");
	int size = OPLL_save_state(y->chip, NULL);
	UInt8* all = calloc(1, size + 4);
	OPLL_save_state(y->chip, all);
	saveStateSet(s, "address", y->address);
	saveStateSet(s, "size", size);
	saveStateSetBuffer(s, "chip", all, size);
	saveStateClose(s);
	free(all);
}
void ym2413LoadState(YM_2413* y) {
	SaveState* s = saveStateOpenForRead("vuvoOpll");
	int size = OPLL_save_state(y->chip, NULL);
	y->address = (UInt8)saveStateGet(s, "address", 0);
	if ((int)saveStateGet(s, "size", 0) == size) {
		UInt8* all = calloc(1, size + 4);
		saveStateGetBuffer(s, "chip", all, size);
		OPLL_load_state(y->chip, all, size);
		free(all);
	}
	saveStateClose(s);
}
void ym2413GetDebugInfo(YM_2413* y, DbgDevice* d) { (void)y; (void)d; }
