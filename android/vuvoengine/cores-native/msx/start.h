/* VuvoRetro Engine: a game on a disk starts without the player knowing the computer.
 * Copyright (C) 2026 GNSOFTECH. GPL-3.0-or-later.
 *
 * An MSX with a drive keeps memory for a second disk unless CTRL is held while it starts, and what is left is
 * too little for many games: CTRL is held until the disk is read for the first time. A loader of its own that
 * puts the stack above FA00 has filled the memory below as it is with two disks, and gets it that way.
 * Japanese computers start with 32 columns, all others with 40. A program that begins with WIDTH 40 stops there
 * with "Illegal function call". The clock chip remembers how the computer starts: 40 columns for such a game.
 * When the program with the WIDTH is not found beforehand and BASIC stops with that error, the computer starts
 * once more, with 40 columns.
 * A disk without AUTOEXEC.BAS only brings up BASIC, and the player had to type the name of the program. The
 * program that starts the game is looked for here and typed in. The same goes for a disk with MSX-DOS that has
 * no AUTOEXEC.BAT and ends at A>.
 *
 * Both engines include this file: blueMSX as the Android engine builds it, and the one of the PC program. */
#ifndef VUVO_MSX_START_H
#define VUVO_MSX_START_H
#include "IoPort.h"
#include "SlotManager.h"
#include <stdlib.h>
#include <string.h>

typedef int (*StartRead)(int sector, UInt8* to);  /* 512 bytes of the first disk; 0 = no such sector */
enum { START_FILES = 256, START_ROOM = 64 * 1024, START_HOLD = 900, START_REST = 40, START_QUIET = 90 };
enum { START_BASIC = 1, START_CODE, START_DOS };
typedef struct { char name[13]; int kind, size, used, calls; UInt8* data; } StartFile;
static struct { int disk, hold, two, wide, rest, typed, settled, again, dos; char line[40]; } start;

static int startSame(const char* a, const char* b) {
	int i;
	for (i = 0; a[i] || b[i]; i++) {
		int x = (UInt8)a[i], y = (UInt8)b[i];
		if (x >= 'a' && x <= 'z') x -= 32;
		if (y >= 'a' && y <= 'z') y -= 32;
		if (x != y) return 0;
	}
	return 1;
}
/* The file a string in quotes names, with or without the drive in front of it. */
static int startFind(const StartFile* f, int n, const UInt8* s, int len) {
	char name[13];
	int i, k = 0;
	if (len > 2 && s[1] == ':') { s += 2; len -= 2; }
	while (len && s[len - 1] == ' ') len--;
	if (len < 1 || len > 12) return -1;
	for (i = 0; i < len; i++) if (s[i] != ' ') name[k++] = (char)s[i];
	name[k] = 0;
	if (k && name[k - 1] == '.') name[k - 1] = 0;
	for (i = 0; i < n; i++) if (startSame(f[i].name, name)) return i;
	return -1;
}
/* What a program does with the screen first: 40 = more than 32 columns without having chosen a screen, 1 =
 * something else, 0 = nothing, up to the end or up to where the program number *next takes over. */
static int startScreen(const StartFile* f, int n, int which, int* next) {
	const UInt8* b = f[which].data;
	const int size = f[which].size, tokens = b[0] == 0xff;
	int i = tokens ? 1 : 0, head = tokens;
	*next = -1;
	while (i < size) {
		int c = b[i], word = 0, k;
		if (head) {
			if (i + 4 >= size || !(b[i] | b[i + 1])) return 0;
			i += 4;
			head = 0;
			continue;
		}
		if (tokens && !c) { head = 1; i++; continue; }
		if (c == '"') {
			for (i++; i < size && b[i] && b[i] != '"' && b[i] != '\r'; i++);
			if (i < size && b[i] == '"') i++;
			continue;
		}
		if (tokens) {
			if (c == 0x8f || c == 0xe6) { while (i < size && b[i]) i++; continue; }  /* REM */
			if (c == 0x84) { while (i < size && b[i] && b[i] != ':') i++; continue; }  /* DATA */
			if ((c >= 0x0b && c <= 0x0e) || c == 0x1c) { i += 3; continue; }  /* numbers */
			if (c == 0x0f || c == 0xff) { i += 2; continue; }
			if (c == 0x1d) { i += 5; continue; }
			if (c == 0x1f) { i += 9; continue; }
			word = c == 0xc5 ? 1 : c == 0xa0 ? 2 : c == 0xb5 || c == 0x8a ? 3 : 0;  /* SCREEN, WIDTH, LOAD or RUN */
			k = i + 1;
		} else {
			static const struct { const char* text; int word; } words[] = {{"SCREEN", 1}, {"WIDTH", 2}, {"BLOAD", 4}, {"LOAD", 3}, {"RUN", 3}, {"REM", 5}, {"'", 5}, {"DATA", 5}};
			unsigned w;
			k = i + 1;
			for (w = 0; !word && w < sizeof(words) / sizeof(words[0]); w++) {
				int l = (int)strlen(words[w].text), j;
				for (j = 0; j < l && i + j < size && (b[i + j] & (b[i + j] >= 'a' ? 0xdf : 0xff)) == words[w].text[j]; j++);
				if (j == l) { word = words[w].word; k = i + l; }
			}
			if (word == 5) { while (i < size && b[i] != '\r' && b[i] != '\n') i++; continue; }
		}
		if (word == 1) return 1;
		while (word && k < size && (b[k] == ' ' || (word == 2 && b[k] == '('))) k++;
		if (word == 2) {
			int v = 0;
			if (tokens) v = k + 1 < size && b[k] == 0x0f ? b[k + 1] : 0;
			else while (k < size && b[k] >= '0' && b[k] <= '9' && v < 1000) v = v * 10 + b[k++] - '0';
			return v > 32 ? 40 : 1;
		}
		if (word == 3 && k < size && b[k] == '"') {
			int e = k + 1, called;
			while (e < size && b[e] && b[e] != '"' && b[e] != '\r') e++;
			called = startFind(f, n, b + k + 1, e - k - 1);
			if (called != which) { *next = called; return 0; }  /* a program may start itself anew */
		}
		i = word ? k : i + 1;
	}
	return 0;
}
static int startNext(const UInt8* fat, int size, int c) {
	const int at = c * 3 / 2;
	return at + 1 >= size ? 0xfff : c & 1 ? fat[at] >> 4 | fat[at + 1] << 4 : fat[at] | (fat[at + 1] & 15) << 8;
}
/* The name says that it starts the game. */
static int startNamed(const char* name) {
	static const char* const words[] = {"AUTO", "START", "LOAD", "BOOT", "MENU", "MAIN", "GAME", "RUN", "INTRO", "OPEN", "TITLE", "GO.", "PLAY", "EXEC"};
	unsigned i;
	for (i = 0; i < sizeof(words) / sizeof(words[0]); i++) if (!strncmp(name, words[i], strlen(words[i]))) return 1;
	return 0;
}
/* What to type at A>: the batch file that starts the game, or the only program. BASIC's own start file comes first. */
static void startDos(const StartFile* f, int n) {
	int i, k, which = -1;
	for (i = 0; i < n; i++) if (startSame(f[i].name, "AUTOEXEC.BAS")) { strcpy(start.line, "BASIC AUTOEXEC.BAS\r"); start.dos = 1; return; }
	for (k = 0; k < 4 && which < 0; k++) {
		int many = 0, last = -1;
		for (i = 0; i < n; i++) {
			const char* dot = strrchr(f[i].name, '.');
			if (!dot || !startSame(dot, k < 2 ? ".BAT" : ".COM") || startSame(f[i].name, "COMMAND.COM")) continue;
			if ((k == 0 || k == 3) && !startNamed(f[i].name)) continue;
			many++; last = i;
		}
		if (many == 1) which = last;
	}
	if (which < 0) return;
	strcpy(start.line, f[which].name);
	strcpy(strrchr(start.line, '.'), "\r");
	start.dos = 1;
}
/* Looks at the disk before the computer is on. two: it is known to want the memory as it is with two drives. */
static void startLook(StartRead read, int two) {
	static UInt8 boot[512], fat[12 * 512], sector[512];
	StartFile* f = calloc(START_FILES, sizeof(StartFile));
	int reserved = 1, fats = 2, per = 2, entries = 112, inFat = 3, n = 0, i, k, best = -1, most = -1, first = -1, dos = 0;
	memset(&start, 0, sizeof(start));
	start.typed = start.settled = 1;
	if (!f || !read(0, boot)) { free(f); return; }
	start.disk = 1;
	for (i = 30; i < 496; i++) if (boot[i] == 0x31 && boot[i + 2] >= 0xc0) { start.two = boot[i + 2] >= 0xfa; break; }  /* LD SP */
	if (two) start.two = 1;
	if ((boot[11] | boot[12] << 8) == 512 && boot[13] && boot[16] && boot[16] < 3 && boot[17] | boot[18] && boot[22]) {
		per = boot[13]; reserved = boot[14] | boot[15] << 8; fats = boot[16]; entries = boot[17] | boot[18] << 8; inFat = boot[22] | boot[23] << 8;
	} else if (read(1, sector) && sector[0] == 0xf8) inFat = 2;  /* one side */
	if (inFat > 12 || entries > START_FILES || reserved > 8 || per > 8) { free(f); return; }
	for (i = 0; i < inFat; i++) if (!read(reserved + i, fat + 512 * i)) { free(f); return; }
	for (i = 0; i < entries; i++) {
		const int root = reserved + fats * inFat, data = root + (entries * 32 + 511) / 512;
		const UInt8* e = sector + i % 16 * 32;
		int c, at = 0, guard = 0;
		char* to = f[n].name;
		if (i % 16 == 0 && !read(root + i / 16, sector)) break;
		if (!e[0]) break;
		if (e[0] == 0xe5 || e[11] & 0x18) continue;
		for (k = 0; k < 11; k++) {
			if (k == 8 && (e[8] != ' ')) *to++ = '.';
			if (e[k] == ' ') continue;
			if (e[k] < 32 || e[k] == '"' || e[k] == 127) break;
			*to++ = (char)e[k];
		}
		*to = 0;
		f[n].size = e[28] | e[29] << 8 | e[30] << 16 | e[31] << 24;
		if (k < 11 || f[n].size < 1) continue;
		if (startSame(f[n].name, "MSXDOS.SYS")) dos |= 1;
		if (startSame(f[n].name, "COMMAND.COM")) dos |= 2;
		if (startSame(f[n].name, "AUTOEXEC.BAT")) dos |= 4;
		if (f[n].size > START_ROOM) f[n].size = START_ROOM;
		f[n].data = calloc(1, f[n].size + per * 512);
		for (c = e[26] | e[27] << 8; f[n].data && c >= 2 && c < 0xff0 && at < f[n].size && guard++ < 1500; c = startNext(fat, inFat * 512, c))
			for (k = 0; k < per && at < f[n].size; k++, at += 512) if (!read(data + (c - 2) * per + k, f[n].data + at)) break;
		if (!f[n].data) continue;
		{
			const UInt8* b = f[n].data;
			const char* dot = strrchr(f[n].name, '.');
			const char* ext = dot ? dot + 1 : "";
			/* A program as BASIC keeps it: FF, then where the second line is in memory. */
			const int link = f[n].size > 12 && b[0] == 0xff && b[2] >= 0x80;
			if (startSame(ext, "BAS") ? b[0] == 0xff || (b[0] >= '0' && b[0] <= '9') || b[0] == ' ' : link) f[n].kind = START_BASIC;
			else if (b[0] == 0xfe && f[n].size > 16 && (startSame(ext, "BIN") || startSame(ext, "OBJ") || startSame(ext, "GAM") || startSame(ext, "LDR"))) f[n].kind = START_CODE;
		}
		if (startSame(f[n].name, "AUTOEXEC.BAS")) first = n;
		n++;
	}
	/* Which program calls which. */
	for (i = 0; i < n; i++) if (f[i].kind == START_BASIC) for (k = 0; k + 2 < f[i].size; k++) if (f[i].data[k] == '"') {
		int e = k + 1, called;
		while (e < f[i].size && e < k + 16 && f[i].data[e] && f[i].data[e] != '"') e++;
		if (e >= f[i].size || f[i].data[e] != '"') continue;
		called = startFind(f, n, f[i].data + k + 1, e - k - 1);
		if (called >= 0 && called != i) { f[called].used++; f[i].calls++; }
		if (called >= 0) k = e;
	}
	if (dos == 3) startDos(f, n);
	if (first < 0 && !(dos & 1)) {
		const char* name;
		for (i = 0; i < n; i++) if (f[i].kind) {
			const int score = (f[i].kind == START_BASIC ? 4000 : 0) + (f[i].used ? 0 : 2000) + (startNamed(f[i].name) ? 1000 : 0) + (f[i].calls > 9 ? 9 : f[i].calls) * 50 + (START_FILES - i) / 8;
			if (score > most) { most = score; best = i; }
		}
		if (best >= 0) {
			name = f[best].name;
			strcpy(start.line, f[best].kind == START_BASIC ? "RUN\"" : "BLOAD\"");
			strcat(start.line, name);
			strcat(start.line, f[best].kind == START_BASIC ? "\"\r" : "\",R\r");
			first = f[best].kind == START_BASIC ? best : -1;
		}
	}
	for (i = 0; first >= 0 && f[first].kind == START_BASIC && i < 6; i++) {
		int next;
		const int how = startScreen(f, n, first, &next);
		if (how) { start.wide = how == 40; break; }
		if (next == first) break;
		first = next;
	}
	for (i = 0; i < START_FILES; i++) free(f[i].data);
	free(f);
}
/* The computer is there and has not run yet. */
static void startPower(void) {
	/* Block 2 of the clock chip: SCREEN 0, WIDTH 40, COLOR 15,4,4, the keys of the bottom line and their click. */
	static const UInt8 how[13] = {10, 0, 0, 0, 40 & 15, 40 >> 4, 15, 4, 4, 3, 0, 0, 0};
	int i;
	if (!start.disk) return;
	start.rest = 0;
	start.hold = START_HOLD;
	start.typed = !start.line[0];
	start.settled = 0;
	if (!start.wide) return;
	ioPortWrite(NULL, 0xb4, 13);
	ioPortWrite(NULL, 0xb5, 8 | 2);
	for (i = 0; i < 13; i++) { ioPortWrite(NULL, 0xb4, i); ioPortWrite(NULL, 0xb5, how[i]); }
	ioPortWrite(NULL, 0xb4, 13);
	ioPortWrite(NULL, 0xb5, 8);
}
/* From here on the game is running: the disk is read, or a state came in. */
static void startRead(void) { start.hold = 0; if (start.dos) start.rest = 0; }
/* 1 = the computer has to be reset now. */
static int startAgain(void) { const int again = start.again; start.again = 0; return again; }
static void startDone(void) { start.hold = 0; start.typed = start.settled = 1; }
static int startWord(int at) { return slotPeek(NULL, (UInt16)at) | slotPeek(NULL, (UInt16)(at + 1)) << 8; }
static void startType(void) {
	const int n = (int)strlen(start.line);
	int i;
	for (i = 0; i < n; i++) slotWrite(NULL, (UInt16)(0xfbf0 + i), (UInt8)start.line[i]);
	slotWrite(NULL, 0xf3fa, 0xf0);
	slotWrite(NULL, 0xf3fb, 0xfb);
	slotWrite(NULL, 0xf3f8, (UInt8)(0xf0 + n));
	slotWrite(NULL, 0xf3f9, (UInt8)((0xfbf0 + n) >> 8));
	start.typed = 1;
	start.rest = 0;
}
/* Once a picture, with the place where the processor is; 1 = CTRL is held. */
static int startTick(int pc) {
	if (start.hold > 0) start.hold--;
	if (start.dos) {
		/* MSX-DOS has been loaded, and the disk rests: it is at A>. */
		if (!start.typed && start.hold <= 0 && ++start.rest >= START_QUIET && startWord(0xf3f8) == startWord(0xf3fa)
			&& startWord(0xf3f8) >= 0xfbf0 && startWord(0xf3f8) < 0xfc18) startType();
	/* BASIC waits for a line: nothing is running (CURLIN), no key is waiting (PUTPNT, GETPNT), and the
	 * processor stays in the main ROM. */
	} else if (!start.typed || !start.settled) {
		if (start.hold > 0 || pc >= 0x4000 || startWord(0xf41c) != 0xffff || startWord(0xf3f8) != startWord(0xf3fa)
			|| startWord(0xf3f8) < 0xfbf0 || startWord(0xf3f8) >= 0xfc18) start.rest = 0;
		else if (++start.rest >= START_REST && start.typed) {
			/* The program has stopped: ERRFLG 5 is "Illegal function call", LINLEN the columns. */
			start.settled = 1;
			if (!start.wide && slotPeek(NULL, 0xf414) == 5 && slotPeek(NULL, 0xf3b0) <= 32) start.wide = start.again = 1;
		} else if (start.rest >= START_REST) startType();
	}
	return start.hold > 0 && !start.two;
}
#endif
