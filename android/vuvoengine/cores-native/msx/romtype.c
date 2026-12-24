/* VuvoRetro Engine: what kind of cartridge a ROM comes from: known ones by their SHA-1 (romtypes.h,
 * made from blueMSX's list), others by the addresses they switch their banks with.
 * Copyright (C) 2026 GNSOFTECH. GPL-3.0-or-later. The guess follows mediaDbGuessRom of blueMSX,
 * Copyright (C) 2003-2006 Daniel Vik, GPL-2.0-or-later. */
#include "media.h"
#include "MediaDb.h"
#include "romtypes.h"
#include <string.h>

static UInt32 turn(UInt32 v, int n) { return v << n | v >> (32 - n); }
static void block(UInt32* h, const UInt8* p) {
	UInt32 w[80], a = h[0], b = h[1], c = h[2], d = h[3], e = h[4];
	int i;
	for (i = 0; i < 16; i++) w[i] = (UInt32)p[4 * i] << 24 | p[4 * i + 1] << 16 | p[4 * i + 2] << 8 | p[4 * i + 3];
	for (; i < 80; i++) w[i] = turn(w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16], 1);
	for (i = 0; i < 80; i++) {
		const UInt32 f = i < 20 ? (b & c) | (~b & d) : i < 40 || i >= 60 ? b ^ c ^ d : (b & c) | (b & d) | (c & d);
		const UInt32 k = i < 20 ? 0x5a827999 : i < 40 ? 0x6ed9eba1 : i < 60 ? 0x8f1bbcdc : 0xca62c1d6;
		const UInt32 t = turn(a, 5) + f + e + k + w[i];
		e = d; d = c; c = turn(b, 30); b = a; a = t;
	}
	h[0] += a; h[1] += b; h[2] += c; h[3] += d; h[4] += e;
}
static UInt64 sha1(const UInt8* p, int size) {  /* its first 8 bytes */
	UInt32 h[5] = {0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0};
	UInt8 last[128] = {0};
	const int rest = size & 63, end = rest < 56 ? 64 : 128;
	const UInt64 bits = (UInt64)size * 8;
	int i;
	for (i = 0; i + 64 <= size; i += 64) block(h, p + i);
	memcpy(last, p + i, rest);
	last[rest] = 0x80;
	for (i = 0; i < 8; i++) last[end - 1 - i] = (UInt8)(bits >> 8 * i);
	block(h, last);
	if (end > 64) block(h, last + 64);
	return (UInt64)h[0] << 32 | h[1];
}
static int guess(const UInt8* p, int size) {
	int n[6] = {0}, i, best = 0;
	if (size <= 0x10000) {
		if (size == 0x10000) return p[0x4000] == 'A' && p[0x4001] == 'B' ? ROM_PLAIN : ROM_ASCII16;
		if (size <= 0x4000 && size > 16 && p[0] == 'A' && p[1] == 'B' && (p[9] & 0xc0) == 0x80) return ROM_BASIC;
		return ROM_PLAIN;
	}
	for (i = 0; i + 16 <= size; i++) if (p[i] == 'M' && !memcmp(p + i, "Mapper: Manbow 2", 16)) return ROM_MANBOW2;
	for (i = 0; i < size - 3; i++) if (p[i] == 0x32) switch (p[i + 1] | p[i + 2] << 8) {
	case 0x4000: case 0x8000: case 0xa000: n[3]++; break;
	case 0x5000: case 0x9000: case 0xb000: n[2]++; break;
	case 0x6000: n[3]++; n[4]++; n[5]++; break;
	case 0x6800: case 0x7800: n[4]++; break;
	case 0x7000: n[2]++; n[4]++; n[5]++; break;
	case 0x77ff: n[5]++; break;
	}
	if (n[4]) n[4]--;
	for (i = 0; i < 6; i++) if (n[i] > 0 && n[i] >= n[best]) best = i;
	return best == 2 ? ROM_KONAMI5 : best == 3 ? ROM_KONAMI4 : best == 4 ? ROM_ASCII8 : best == 5 ? ROM_ASCII16 : ROM_STANDARD;
}
int romTypeOf(const UInt8* rom, int size) {
	const UInt64 key = sha1(rom, size);
	int from = 0, to = sizeof(romTypes) / sizeof(romTypes[0]);
	while (from < to) {
		const int at = (from + to) / 2;
		if (romTypes[at].sha1 == key) return romTypes[at].type;
		if (romTypes[at].sha1 < key) from = at + 1; else to = at;
	}
	return guess(rom, size);
}
