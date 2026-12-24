/* VuvoRetro Engine: what is plugged into the MSX, all of it in memory.
 * Copyright (C) 2026 GNSOFTECH. GPL-3.0-or-later. */
#ifndef VUVO_MSX_MEDIA_H
#define VUVO_MSX_MEDIA_H
#include "MsxTypes.h"
#include <stddef.h>

/* The numbers the page sends along with each file. */
enum {
	PART_GAME = 1, PART_SLOT2 = 2, PART_DISK = 3,
	PART_MSX1 = 16, PART_MSX2, PART_MSX2P, PART_SUB2, PART_SUB2P, PART_KANJI, PART_KANJI_DRIVER,
	PART_MUSIC, PART_FMPAC, PART_DISK_TC8566AF, PART_DISK_WD2793, PART_DISK_MB8877A,
	PART_SCCI, PART_AUDIO, PART_MOON, PART_GM2, PART_DOS2, PART_LAST = 33
};
enum { DISKS = 20, SECTOR = 512 };

/* parts.c */
typedef struct { int role; const UInt8* data; int size; } Part;
const Part* partOf(int role, int nth);
void partsTake(const UInt8* all, size_t size);  /* keeps the pointer, not a copy */
void partsDrop(void);
/* How the computer is built, as msx-files.js knows it of the disk. */
int partsMachine(void);  /* 0 = choose, 1 MSX, 2 MSX2, 3 MSX2+ */
int partsDrive(void);  /* 1 = the disk drive is a cartridge, 0 = it is inside */
int partsTwo(void);  /* 1 = the disk was made on a computer with memory for two drives */
int partsMemory(void);  /* where in slot 3 the memory is; -1 = to be found on the disk */

/* romtype.c */
int romTypeOf(const UInt8* rom, int size);

/* disks.c */
int disksOpen(void);  /* every PART_DISK and, behind them, an empty one to save on */
void disksClose(void);
int disksCount(void);
int disksIndex(void);
void disksInsert(int index);
void diskWasRead(void);  /* libretro.c: the game on it is starting */
void disksTick(void);  /* once a picture: puts in the disk the game is waiting for */
/* What the game wrote, on disks and in battery memory: the save of the game. */
size_t savesSize(void);
void savesGet(UInt8* out);
void savesSet(const UInt8* in, size_t size);

/* store.c: states and battery memory */
void storeClear(void);
size_t storeSize(void);
void storeWrite(UInt8* out);
int storeRead(const UInt8* in, size_t size);
int batteryCount(void);
UInt8* batteryAt(int i, int* size);
void batteryForget(void);
#endif
