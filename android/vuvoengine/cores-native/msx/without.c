/* VuvoRetro Engine: what blueMSX's parts call but this core does without: tape, printer, MIDI, a
 * mouse, the debugger, other computers than the MSX, the sound of the disk drive, files.
 * Copyright (C) 2026 GNSOFTECH. GPL-3.0-or-later. */
#include "Board.h"
#include "Casette.h"
#include "MSXMidi.h"
#include "FdcAudio.h"
#include "PrinterIO.h"
#include "CoinDevice.h"
#include "RomLoader.h"
#include "ArchInput.h"
#include <stdlib.h>

int tapeInsert(char* name, const char* zip) { (void)name; (void)zip; return 0; }
void tapeLoadState(void) {}
void tapeSaveState(void) {}
UInt8 tapeRead(UInt8* value) { (void)value; return 0; }
UInt8 tapeReadHeader(void) { return 0; }
UInt8 tapeWrite(UInt8 value) { (void)value; return 0; }
UInt8 tapeWriteHeader(void) { return 0; }

PrinterIO* printerIOCreate(void) { return NULL; }
void printerIODestroy(PrinterIO* p) { (void)p; }
int printerIODoStrobe(PrinterIO* p) { (void)p; return 0; }
void printerIOWrite(PrinterIO* p, UInt8 value) { (void)p; (void)value; }
int printerIOGetStatus(PrinterIO* p) { (void)p; return 0; }

int MSXMidiCreate(int external) { (void)external; return 0; }
void archMidiUpdateVolume(int left, int right) { (void)left; (void)right; }
CoinDevice* coinDeviceCreate(void) { return NULL; }
UInt8 coinDeviceRead(CoinDevice* c) { (void)c; return 0; }
void archMouseEmuEnable(AmEnableMode mode) { (void)mode; }
int archMouseGetButtonState(int always) { (void)always; return 0; }
void archMouseGetState(int* dx, int* dy) { *dx = *dy = 0; }

FdcAudio* fdcAudioCreate(FdcAudioType type) { (void)type; return NULL; }
void fdcAudioDestroy(FdcAudio* f) { (void)f; }
void fdcAudioReset(FdcAudio* f) { (void)f; }
void fdcAudioSetMotor(FdcAudio* f, int on) { (void)f; (void)on; }
void fdcAudioSetReadWrite(FdcAudio* f) { (void)f; }

int debuggerCheckVramAccess(void) { return 0; }
void debuggerSetBreakpoint(UInt16 slot, UInt16 page, UInt16 address) { (void)slot; (void)page; (void)address; }
void debuggerTrace(const char* text) { (void)text; }
void archTrap(UInt8 value) { (void)value; }
void archVideoOutputChange(void) {}
void* archScreenCapture(int type, int* size, int bmp) { (void)type; (void)bmp; *size = 0; return NULL; }
void actionEmuTogglePause(void) {}

int sviCreate(Machine* m, VdpSyncMode s, BoardInfo* b) { (void)m; (void)s; (void)b; return 0; }
int colecoCreate(Machine* m, VdpSyncMode s, BoardInfo* b) { (void)m; (void)s; (void)b; return 0; }
int adamCreate(Machine* m, VdpSyncMode s, BoardInfo* b) { (void)m; (void)s; (void)b; return 0; }
int sg1000Create(Machine* m, VdpSyncMode s, BoardInfo* b) { (void)m; (void)s; (void)b; return 0; }

UInt8* romLoad(const char* name, const char* zip, int* size) { (void)name; (void)zip; *size = 0; return NULL; }
MediaType* mediaDbGuessRom(const void* rom, int size) { (void)rom; (void)size; return NULL; }
RomType mediaDbGetRomType(MediaType* m) { (void)m; return ROM_UNKNOWN; }
int romTypeIsRom(RomType t) { (void)t; return 0; }
int romTypeIsMegaRom(RomType t) { (void)t; return 0; }
int romTypeIsMegaRam(RomType t) { (void)t; return 0; }
int romTypeIsFmPac(RomType t) { (void)t; return 0; }
