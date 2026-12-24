/* VuvoRetro Engine: the files of one MSX game, as the app sends them.
 * Copyright (C) 2026 GNSOFTECH. GPL-3.0-or-later.
 *
 * "VMSX", how the computer is built, count, 0, 0, then for each file: role, 0, 0, 0, size (u32), bytes, up to 4 rounded. */
#include "media.h"
#include <stdlib.h>
#include <string.h>

static Part part[32];
static int parts, built;

void partsDrop(void) { parts = built = 0; }
int partsMachine(void) { return built & 3; }
int partsDrive(void) { return built >> 2 & 1; }
int partsTwo(void) { return built >> 3 & 1; }
int partsMemory(void) { return built & 64 ? built >> 4 & 3 : -1; }
void partsTake(const UInt8* a, size_t n) {
	int count;
	UInt32 size;
	partsDrop();
	if (n < 8 || memcmp(a, "VMSX", 4)) return;
	built = a[4];
	count = a[5];
	a += 8;
	n -= 8;
	while (count-- && n >= 8 && parts < 32) {
		memcpy(&size, a + 4, 4);
		if (size > n - 8) return;
		part[parts].role = a[0];
		part[parts].data = a + 8;
		part[parts++].size = size;
		size = (size + 3) & ~3u;
		if (size > n - 8) return;
		a += 8 + size;
		n -= 8 + size;
	}
}
const Part* partOf(int role, int nth) {
	int i;
	for (i = 0; i < parts; i++) if (part[i].role == role && !nth--) return &part[i];
	return NULL;
}
