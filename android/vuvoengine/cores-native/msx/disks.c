/* VuvoRetro Engine: the disk drive of the MSX. Images stay in memory as they came; what a game
 * writes is kept beside them, sector by sector, and saved with the game.
 * Copyright (C) 2026 GNSOFTECH. GPL-3.0-or-later. */
#include "media.h"
#include "Disk.h"
#include <stdlib.h>
#include <string.h>

enum { EMPTY = 720 * 1024 };
typedef struct {
	const UInt8* image;
	int size, sides, tracks, perTrack;
	UInt8** changed;  /* a sector each, NULL = as it came */
} Image;
static Image disk[DISKS + 1];
static int disks, inserted = -1, justChanged, enabled;
static UInt8* blank;
/* What the game read last, for disksTick: groups of reads with a pause between them. */
enum { FEW = 12, REST = 20 };
static struct { UInt16 sector[FEW]; int count; } look, before;
static int rest, wrote, tried;

static int sectors(const Image* d) { return d->size / SECTOR; }

/* An MSX-DOS disk with nothing on it: 80 tracks, both sides, 9 sectors. */
static void makeBlank(void) {
	static const UInt8 boot[] = {0xeb, 0xfe, 0x90, 'V', 'U', 'V', 'O', ' ', ' ', ' ', ' ', 0, 2, 2, 1, 0, 2, 112, 0, 0xa0, 5, 0xf9, 3, 0, 9, 0, 2, 0, 0, 0, 0xc9};
	int fat;
	blank = calloc(1, EMPTY);
	memcpy(blank, boot, sizeof(boot));
	for (fat = 0; fat < 2; fat++) {
		UInt8* f = blank + SECTOR * (1 + 3 * fat);
		f[0] = 0xf9;
		f[1] = f[2] = 0xff;
	}
}

static void measure(Image* d) {
	const UInt8* b = d->image;
	int media = b[0x15], per = b[0x18] | b[0x19] << 8, sides = b[0x1a] | b[0x1b] << 8;
	d->sides = 2;
	d->perTrack = 9;
	if (d->size == 720 * 1024) ;
	else if (d->size == 360 * 1024) d->sides = 1;
	else if (d->size == 640 * 1024) d->perTrack = 8;
	else if (d->size == 320 * 1024) { d->sides = 1; d->perTrack = 8; }
	/* 360 and 320 KB may also be 40 tracks on both sides: the disk says so. */
	if ((b[0] == 0xeb || b[0] == 0xe9) && media >= 0xf8 && (per == 8 || per == 9) && (sides == 1 || sides == 2)) {
		d->perTrack = per;
		d->sides = sides;
	} else if (d->size >= 2 * SECTOR && d->size < 720 * 1024 && b[SECTOR] >= 0xf8) {
		d->perTrack = b[SECTOR] & 2 ? 8 : 9;
		d->sides = b[SECTOR] & 1 ? 2 : 1;
	}
	d->tracks = sectors(d) / (d->perTrack * d->sides);
}
int disksOpen(void) {
	const Part* p;
	disksClose();
	while (disks < DISKS && (p = partOf(PART_DISK, disks))) {
		disk[disks].image = p->data;
		disk[disks].size = p->size;
		disks++;
	}
	if (!disks) return 0;
	makeBlank();
	disk[disks].image = blank;
	disk[disks++].size = EMPTY;
	{
		int i;
		for (i = 0; i < disks; i++) {
			if (disk[i].size < 4 * SECTOR) return 0;
			measure(&disk[i]);
			disk[i].changed = calloc(sectors(&disk[i]), sizeof(UInt8*));
		}
	}
	inserted = 0;
	look.count = before.count = rest = wrote = tried = 0;
	justChanged = 1;
	return disks;
}
void disksClose(void) {
	int i, s;
	for (i = 0; i < disks; i++) {
		if (disk[i].changed) for (s = 0; s < sectors(&disk[i]); s++) free(disk[i].changed[s]);
		free(disk[i].changed);
	}
	memset(disk, 0, sizeof(disk));
	free(blank);
	blank = NULL;
	disks = 0;
	inserted = -1;
}
int disksCount(void) { return disks; }
int disksIndex(void) { return inserted < 0 ? 0 : inserted; }
void disksInsert(int i) { if (i >= 0 && i < disks && i != inserted) { inserted = i; justChanged = 1; } tried = disks; }

/* A game that wants its next disk looks at a few sectors of the one that is in, does not find what it
 * expects and asks for the disk; at a key (or by itself) it looks at the same sectors again. Seeing that,
 * the next disk goes in. Never right after the game wrote, and never the empty disk. Once every disk had
 * its turn and none was read further, or the player chose one, it rests until the game loads again. */
static void looked(int s) {
	diskWasRead();
	if (look.count < FEW) look.sector[look.count] = (UInt16)s;
	look.count++;
	rest = 0;
}
void disksTick(void) {
	int again;
	if (wrote) wrote--;
	if (disks < 3 || !look.count || ++rest < REST) return;
	again = look.count <= FEW && look.count == before.count && !memcmp(look.sector, before.sector, look.count * sizeof(UInt16));
	before = look;
	if (look.count > FEW) tried = 0;
	look.count = rest = 0;
#ifdef DISK_TRACE
	{ extern int printf(const char*, ...); int i; printf("{%d:%d%s", inserted, before.count, again ? "=" : ""); for (i = 0; i < before.count && i < 4; i++) printf(",%d", before.sector[i]); printf("}"); }
#endif
#ifdef DISK_STAY
	return;
#endif
	if (!again || wrote || tried >= disks - 1 || inserted < 0 || inserted >= disks - 1) return;
	{
		const int turn = tried + 1;
		disksInsert((inserted + 1) % (disks - 1));
		tried = turn;
	}
	before.count = 0;
}

static const UInt8* sectorAt(const Image* d, int s) {
	return s < 0 || s >= sectors(d) ? NULL : d->changed[s] ? d->changed[s] : d->image + s * SECTOR;
}
static void write(Image* d, int s, const UInt8* data) {
	if (!memcmp(sectorAt(d, s), data, SECTOR)) return;
	if (!d->changed[s]) d->changed[s] = malloc(SECTOR);
	memcpy(d->changed[s], data, SECTOR);
}

size_t savesSize(void) {
	size_t n = 4;
	int i, s, size;
	for (i = 0; i < batteryCount(); i++) { batteryAt(i, &size); n += 4 + size; }
	for (i = 0; i < disks; i++) for (s = 0; s < sectors(&disk[i]); s++) if (disk[i].changed[s]) n += 4 + SECTOR;
	return n == 4 ? 0 : n;
}
/* "VMS1", then pieces: battery memory (0x80000000 + its size) in order, sectors (disk << 16 + sector). */
void savesGet(UInt8* out) {
	int i, s, size;
	UInt32 id;
	if (!savesSize()) return;
	memcpy(out, "VMS1", 4);
	out += 4;
	for (i = 0; i < batteryCount(); i++) {
		const UInt8* b = batteryAt(i, &size);
		id = 0x80000000u | size;
		memcpy(out, &id, 4);
		memcpy(out + 4, b, size);
		out += 4 + size;
	}
	for (i = 0; i < disks; i++) for (s = 0; s < sectors(&disk[i]); s++) if (disk[i].changed[s]) {
		id = (UInt32)i << 16 | s;
		memcpy(out, &id, 4);
		memcpy(out + 4, disk[i].changed[s], SECTOR);
		out += 4 + SECTOR;
	}
}
void savesSet(const UInt8* in, size_t n) {
	int i, s, size, next = 0;
	UInt32 id;
	for (i = 0; i < disks; i++) for (s = 0; s < sectors(&disk[i]); s++) { free(disk[i].changed[s]); disk[i].changed[s] = NULL; }
	if (n < 4 || memcmp(in, "VMS1", 4)) return;
	in += 4;
	n -= 4;
	while (n > 4) {
		memcpy(&id, in, 4);
		in += 4;
		n -= 4;
		if (id & 0x80000000u) {
			const size_t len = id & 0x7fffffff;
			if (len > n) return;
			if (next < batteryCount()) {
				UInt8* b = batteryAt(next++, &size);
				if ((size_t)size == len) memcpy(b, in, len);
			}
			in += len;
			n -= len;
		} else {
			if (n < SECTOR) return;
			i = id >> 16;
			s = id & 0xffff;
			if (i < disks && s < sectors(&disk[i])) write(&disk[i], s, in);
			in += SECTOR;
			n -= SECTOR;
		}
	}
}

/* Disk.h, for the disk controllers. Only drive A has a disk. */
static Image* drive(int id) { return id == 0 && inserted >= 0 ? &disk[inserted] : NULL; }
static int sectorNumber(const Image* d, int sector, int side, int track) {
	return sector < 1 || sector > d->perTrack || side >= d->sides ? -1 : sector - 1 + d->perTrack * (track * d->sides + side);
}
UInt8 diskChange(int id, const char* name, const char* zip) { (void)id; (void)name; (void)zip; return 1; }
void diskSetInfo(int id, char* name, const char* zip) { (void)id; (void)name; (void)zip; }
void diskEnable(int id, int on) { if (id == 0) enabled = on; }
UInt8 diskEnabled(int id) { return id == 0 && enabled; }
UInt8 diskReadOnly(int id) { (void)id; return 0; }
UInt8 diskPresent(int id) { return drive(id) != NULL; }
int diskIsCdrom(int id) { (void)id; return 0; }
int diskGetSectorsPerTrack(int id) { return drive(id) ? drive(id)->perTrack : 0; }
int diskGetSides(int id) { return drive(id) ? drive(id)->sides : 0; }
int diskGetSectorSize(int id, int side, int track, int density) { (void)side; (void)track; (void)density; return drive(id) ? SECTOR : 0; }
int diskChanged(int id) {
	const int was = justChanged;
	if (id) return 0;
	justChanged = 0;
	return was;
}
DSKE diskRead(int id, UInt8* out, int s) {
	const Image* d = drive(id);
	const UInt8* from = d ? sectorAt(d, s) : NULL;
	if (!from) return DSKE_NO_DATA;
	memcpy(out, from, SECTOR);
	looked(s);
	return DSKE_OK;
}
DSKE diskReadSector(int id, UInt8* out, int sector, int side, int track, int density, int* size) {
	const Image* d = drive(id);
	(void)density;
	if (size) *size = SECTOR;
	return d ? diskRead(id, out, sectorNumber(d, sector, side, track)) : DSKE_NO_DATA;
}
UInt8 diskWrite(int id, UInt8* data, int s) {
	Image* d = drive(id);
	if (!d || !sectorAt(d, s)) return 0;
	write(d, s, data);
	wrote = 300;
	return 1;
}
UInt8 diskWriteSector(int id, UInt8* data, int sector, int side, int track, int density) {
	const Image* d = drive(id);
	(void)density;
	return d ? diskWrite(id, data, sectorNumber(d, sector, side, track)) : 0;
}
