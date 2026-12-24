/* VuvoRetro Engine: blueMSX's save states and battery memory, kept in memory instead of files.
 * Copyright (C) 2026 GNSOFTECH. GPL-3.0-or-later. */
#include "media.h"
#include "ziphelper.h"
#include "sramLoader.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

/* A state: named pieces, as SaveState.c hands them over. */
typedef struct Piece { struct Piece* next; char name[64]; UInt32 size; UInt8 data[]; } Piece;
static Piece *pieces, **end = &pieces;

void storeClear(void) {
	while (pieces) { Piece* p = pieces; pieces = p->next; free(p); }
	end = &pieces;
}
static void add(const char* name, const void* data, UInt32 size) {
	Piece* p = calloc(1, sizeof(*p) + size + 8);
	strncpy(p->name, name, sizeof(p->name) - 1);
	p->size = size;
	memcpy(p->data, data, size);
	*end = p;
	end = &p->next;
}
void memZipFileSystemCreate(int n) { (void)n; }
void memZipFileSystemDestroy(void) {}
void zipCacheReadOnlyZip(const char* name) { (void)name; }
int zipSaveFile(const char* zip, const char* name, int append, void* data, int size) {
	(void)zip;
	if (!append) storeClear();
	if (size < 0 || !data) return size == 0;
	add(name, data, size);
	return 1;
}
void* zipLoadFile(const char* zip, const char* name, int* size) {
	Piece* p;
	void* out;
	(void)zip;
	for (p = pieces; p && strcmp(p->name, name); p = p->next);
	*size = p ? p->size : 0;
	out = calloc(1, *size + 8);
	if (p) memcpy(out, p->data, p->size);
	return out;
}
size_t storeSize(void) {
	size_t n = 4;
	Piece* p;
	for (p = pieces; p; p = p->next) n += 68 + ((p->size + 3) & ~3u);
	return n;
}
void storeWrite(UInt8* out) {
	Piece* p;
	UInt32 count = 0;
	for (p = pieces; p; p = p->next) count++;
	memcpy(out, &count, 4);
	out += 4;
	for (p = pieces; p; p = p->next) {
		memcpy(out, p->name, 64);
		memcpy(out + 64, &p->size, 4);
		memcpy(out + 68, p->data, p->size);
		out += 68 + ((p->size + 3) & ~3u);
	}
}
int storeRead(const UInt8* in, size_t size) {
	UInt32 count, n;
	storeClear();
	if (size < 4) return 0;
	memcpy(&count, in, 4);
	in += 4;
	size -= 4;
	if (!count || count > 4096) return 0;
	while (count--) {
		char name[64];
		if (size < 68) return 0;
		memcpy(name, in, 64);
		name[63] = 0;
		memcpy(&n, in + 64, 4);
		if (n > 0x1000000 || size - 68 < ((n + 3) & ~3u)) return 0;
		add(name, in + 68, n);
		in += 68 + ((n + 3) & ~3u);
		size -= 68 + ((n + 3) & ~3u);
	}
	return 1;
}

/* Battery memory stays where the cartridge keeps it; it is read from there when the game is saved. */
static struct { UInt8* at; int size; } battery[8];
static int batteries;

void batteryForget(void) { batteries = 0; }
int batteryCount(void) { return batteries; }
UInt8* batteryAt(int i, int* size) { *size = battery[i].size; return battery[i].at; }

const char* sramCreateFilenameWithSuffix(const char* rom, char* suffix, char* ext) {
	static char name[64];
	(void)ext;
	snprintf(name, sizeof(name), "%.40s%.16s", rom ? rom : "", suffix ? suffix : "");
	return name;
}
const char* sramCreateFilename(const char* rom) { return sramCreateFilenameWithSuffix(rom, "", NULL); }
void sramLoad(const char* name, UInt8* sram, int size, void* header, int headerSize) {
	(void)name; (void)header; (void)headerSize;
	if (sram && size > 0 && batteries < 8) { battery[batteries].at = sram; battery[batteries++].size = size; }
}
void sramSave(const char* name, UInt8* sram, int size, void* header, int headerSize) {
	(void)name; (void)sram; (void)size; (void)header; (void)headerSize;
}
