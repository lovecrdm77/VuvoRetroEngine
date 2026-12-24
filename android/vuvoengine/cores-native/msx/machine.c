/* VuvoRetro Engine: puts an MSX together out of blueMSX's parts and the files of one game.
 * Copyright (C) 2026 GNSOFTECH. GPL-3.0-or-later.
 *
 * Slots: 0 the main ROM, 1 and 2 cartridges, 3 memory, the second ROM, the disk drive and the FM ROM.
 * The drive is only there for games on disk: its ROM takes memory that some cartridges need. Computers of 1983 to 1985
 * had it as a cartridge, and loaders that move the memory by hand count on that: then it is in slot 1. */
#include "media.h"
#include "cbios.h"
#include "Machine.h"
#include "Board.h"
#include "SlotManager.h"
#include "MegaromCartridge.h"
#include "ramMapper.h"
#include "ramNormal.h"
#include "romMapperStandard.h"
#include "romMapperMsxDos2.h"
#include "romMapperKonami5.h"
#include "romMapperNormal.h"
#include "romMapperPlain.h"
#include "romMapperBasic.h"
#include "romMapperKonami4.h"
#include "romMapperKonami4nf.h"
#include "romMapperASCII8.h"
#include "romMapperASCII16.h"
#include "romMapperASCII16nf.h"
#include "romMapperASCII8sram.h"
#include "romMapperASCII16sram.h"
#include "romMapperKoei.h"
#include "romMapperRType.h"
#include "romMapperCrossBlaim.h"
#include "romMapperHarryFox.h"
#include "romMapperLodeRunner.h"
#include "romMapperKorean80.h"
#include "romMapperKorean90.h"
#include "romMapperKorean126.h"
#include "romMapperKonamiSynth.h"
#include "romMapperKonamiWordPro.h"
#include "romMapperMajutsushi.h"
#include "romMapperHolyQuran.h"
#include "romMapperGameMaster2.h"
#include "romMapperHalnote.h"
#include "romMapperMatraINK.h"
#include "romMapperMuPack.h"
#include "romMapperDooly.h"
#include "romMapperFMPAC.h"
#include "romMapperFMPAK.h"
#include "romMapperPAC.h"
#include "romMapperMsxMusic.h"
#include "romMapperSCCplus.h"
#include "romMapperMegaFlashRomScc.h"
#include "romMapperKanji.h"
#include "romMapperPhilipsFdc.h"
#include "romMapperNationalFdc.h"
#include "romMapperTC8566AF.h"
#include "romMapperMsxPrn.h"
#include "romMapperF4device.h"
#include <stdlib.h>
#include <string.h>

extern int vuvoSound(const Part* p);
UInt8* g_mainRam;
UInt32 g_mainRamSize;

/* A main ROM of 1983-84 fits every MSX; the app picks by what the player has and what the game is. */
static struct { int kind, ramAt, driveOut; const Part *main, *sub; } made;
static UInt8 bios[0x8000];

static int cartridge(int slot, const char* name, const UInt8* from, int size, int type) {
	/* The cartridges copy what they keep, some look a little past the end of it. */
	UInt8* rom = calloc(1, (size + 0x3fff) & ~0x3fff);
	int ok = 1;
	memcpy(rom, from, size);
	if (type <= 0) type = romTypeOf(from, size);
	switch (type) {
	case ROM_0x4000: case ROM_0xC000: ok = romMapperNormalCreate(name, rom, size, slot, 0, type == ROM_0xC000 ? 6 : 2); break;
	case ROM_BASIC: ok = romMapperBasicCreate(name, rom, size, slot, 0, 4); break;
	case ROM_PLAIN: case ROM_PLAYBALL: case ROM_KONAMKBDMAS: ok = romMapperPlainCreate(name, rom, size, slot, 0, 0); break;
	case ROM_STANDARD: ok = romMapperStandardCreate(name, rom, size, slot, 0, 2); break;
	case ROM_MSXDOS2: ok = romMapperMsxDos2Create(name, rom, size, slot, 0, 2); break;
	case ROM_KONAMI5: ok = romMapperKonami5Create(name, rom, size, slot, 0, 2); break;
	case ROM_KONAMI4: ok = romMapperKonami4Create(name, rom, size, slot, 0, 2); break;
	case ROM_KONAMI4NF: ok = romMapperKonami4nfCreate(name, rom, size, slot, 0, 2); break;
	/* Without the recorded voices of the baseball cartridge, which are not ours to give out. */
	case ROM_ASCII8: case ROM_NETTOUYAKYUU: ok = romMapperASCII8Create(name, rom, size, slot, 0, 2); break;
	case ROM_ASCII16: ok = romMapperASCII16Create(name, rom, size, slot, 0, 2); break;
	case ROM_ASCII16NF: ok = romMapperASCII16nfCreate(name, rom, size, slot, 0, 2); break;
	case ROM_ASCII8SRAM: ok = romMapperASCII8sramCreate(name, rom, size, slot, 0, 2); break;
	case ROM_ASCII16SRAM: ok = romMapperASCII16sramCreate(name, rom, size, slot, 0, 2); break;
	case ROM_KOEI: ok = romMapperKoeiCreate(name, rom, size, slot, 0, 2); break;
	case ROM_RTYPE: ok = romMapperRTypeCreate(name, rom, size, slot, 0, 2); break;
	case ROM_CROSSBLAIM: ok = romMapperCrossBlaimCreate(name, rom, size, slot, 0, 0); break;
	case ROM_HARRYFOX: ok = romMapperHarryFoxCreate(name, rom, size, slot, 0, 2); break;
	case ROM_LODERUNNER: ok = romMapperLodeRunnerCreate(name, rom, size, slot, 0, 4); break;
	case ROM_KOREAN80: ok = romMapperKorean80Create(name, rom, size, slot, 0, 2); break;
	case ROM_KOREAN90: ok = romMapperKorean90Create(name, rom, size, slot, 0, 2); break;
	case ROM_KOREAN126: ok = romMapperKorean126Create(name, rom, size, slot, 0, 2); break;
	case ROM_KONAMISYNTH: ok = romMapperKonamiSynthCreate(name, rom, size, slot, 0, 2); break;
	case ROM_KONWORDPRO: ok = romMapperKonamiWordProCreate(name, rom, size, slot, 0, 2); break;
	case ROM_MAJUTSUSHI: ok = romMapperMajutsushiCreate(name, rom, size, slot, 0, 2); break;
	case ROM_HOLYQURAN: ok = romMapperHolyQuranCreate(name, rom, size, slot, 0, 2); break;
	case ROM_GAMEMASTER2: ok = romMapperGameMaster2Create(name, rom, size, slot, 0, 2); break;
	case ROM_HALNOTE: ok = romMapperHalnoteCreate(name, rom, size, slot, 0, 0); break;
	case ROM_MATRAINK: ok = romMapperMatraINKCreate(name, rom, size, slot, 0, 0); break;
	case ROM_MUPACK: ok = romMapperMuPackCreate(name, rom, size, slot, 0, 2); break;
	case ROM_DOOLY: ok = romMapperDoolyCreate(name, rom, size, slot, 0, 2); break;
	case ROM_FMPAC: ok = romMapperFMPACCreate(name, rom, size, slot, 0, 2); break;
	case ROM_FMPAK: ok = romMapperFMPAKCreate(name, rom, size, slot, 0, 0); break;
	case ROM_SCC: ok = romMapperSCCplusCreate(name, rom, size, slot, 0, 2, SCC_EXTENDED); break;
	case ROM_SCCPLUS: ok = romMapperSCCplusCreate(name, rom, size, slot, 0, 2, SCCP_EXTENDED); break;
	case ROM_MANBOW2:
		ok = romMapperMegaFlashRomSccCreate(name, rom, size > 0x70000 ? 0x70000 : size, slot, 0, 2, 0x7f, 0x80000, 0);
		break;
	case ROM_MANBOW2_V2: ok = romMapperMegaFlashRomSccCreate(name, rom, size, slot, 0, 2, 0x7f, 0x100000, 1); break;
	case ROM_HAMARAJANIGHT: ok = romMapperMegaFlashRomSccCreate(name, rom, size, slot, 0, 2, 0xcf, 0x100000, 1); break;
	case ROM_MEGAFLSHSCC: ok = romMapperMegaFlashRomSccCreate(name, rom, size, slot, 0, 2, 0, 0x80000, 0); break;
	case ROM_MEGAFLSHSCCPLUS: ok = romMapperMegaFlashRomSccCreate(name, rom, size, slot, 0, 2, 0, 0x100000, 1); break;
	default: ok = romMapperPlainCreate(name, rom, size, slot, 0, 0);
	}
	free(rom);
	return ok;
}

static int plug(const Part* p, int slot, int sslot, int page, const char* name) {
	return romMapperNormalCreate(name, (UInt8*)p->data, p->size, slot, sslot, page);
}
static int drive(int slot, int sslot) {
	const Part* p;
	if ((p = partOf(PART_DISK_TC8566AF, 0))) return romMapperTC8566AFCreate("disk", (UInt8*)p->data, p->size, slot, sslot, 2, ROM_TC8566AF);
	if ((p = partOf(PART_DISK_WD2793, 0))) return romMapperPhilipsFdcCreate("disk", (UInt8*)p->data, p->size, slot, sslot, 2);
	if ((p = partOf(PART_DISK_MB8877A, 0))) return romMapperNationalFdcCreate("disk", (UInt8*)p->data, p->size, slot, sslot, 2);
	return 0;
}

/* A number in BASIC: 0x0f and a byte, or 0x0b, 0x0c, 0x1c and a word. *next = what comes after it. */
static int number(const UInt8* b, const UInt8** next) {
	if (*b == 0x0f) { *next = b + 2; return b[1]; }
	if (*b == 0x0b || *b == 0x0c || *b == 0x1c) { *next = b + 3; return b[1] | b[2] << 8; }
	return -1;
}
static const UInt8* past(const UInt8* b, const UInt8* end) { while (b < end && *b == ' ') b++; return b; }
/* Makers put the memory in different places of slot 3, and many loaders on disk were written for one
 * computer: their BASIC says POKE -1,&HAA or POKE &HFFFF,&HAA (memory in 3-2) or &HFF (3-3), or their machine
 * code LD A,&HAA, LD (&HFFFF),A. The computer is built to suit. The PC program does the same (native.js). */
static int memoryPlace(void) {
	const Part* p;
	int n, i, place = 0;
	for (n = 0; (p = partOf(PART_DISK, n)); n++) {
		const UInt8* b = p->data;
		for (i = 0; i + 24 < p->size; i++) {
			const UInt8 *v, *end = b + i + 12;
			int value;
			if (b[i] != 0x98) continue;
			v = past(b + i + 1, end);
			if (*v == 0xf2) {  /* minus one */
				v = past(v + 1, end);
				if (*v == 0x12) v++;
				else if (number(v, &v) != 1) continue;
			} else if (number(v, &v) != 0xffff) continue;
			v = past(v, end);
			if (*v != ',') continue;
			value = number(past(v + 1, end), &v);
			if (value == 0xaa || value == 0x55 || value == 0xff) return value & 3;
		}
	}
	for (n = 0; (p = partOf(PART_DISK, n)); n++) {
		const UInt8* b = p->data;
		for (i = 0; i + 5 <= p->size; i++) {
			if (b[i] != 0x3e || b[i + 2] != 0x32 || b[i + 3] != 0xff || b[i + 4] != 0xff) continue;
			if (b[i + 1] % 0x55) continue;
			if (!(b[i + 1] & 3) || (place && place != (b[i + 1] & 3))) return 0;  /* not always the same */
			place = b[i + 1] & 3;
		}
		if (place) break;
	}
	return place;
}

/* Which MSX, before it is built. 0 = the disks have no drive to go into. */
int machineChoose(Machine* m) {
	const int disk = disksCount() > 0;
	int want = partsMachine();
	if (disk && !partOf(PART_DISK_TC8566AF, 0) && !partOf(PART_DISK_WD2793, 0) && !partOf(PART_DISK_MB8877A, 0)) return 0;
	memset(m, 0, sizeof(*m));
	memset(&made, 0, sizeof(made));
	if (!want) want = partOf(PART_MSX2P, 0) && partOf(PART_SUB2P, 0) ? 3 : partOf(PART_MSX2, 0) && partOf(PART_SUB2, 0) ? 2 :
		partOf(PART_MSX1, 0) && disk ? 1 : 3;
	made.kind = want;
	made.main = partOf(want == 3 ? PART_MSX2P : want == 2 ? PART_MSX2 : PART_MSX1, 0);
	made.sub = want == 1 ? NULL : partOf(want == 3 ? PART_SUB2P : PART_SUB2, 0);
	if (made.main && (made.main->size != 0x8000 || (want > 1 && !made.sub))) made.main = NULL;

	made.ramAt = !made.main ? 2 : partsMemory() >= 0 ? partsMemory() : disk ? memoryPlace() : 0;
	/* What the player plugs in goes first. */
	made.driveOut = disk && partsDrive() && !partOf(PART_GAME, 0) && !partOf(PART_DOS2, 0) && !(partOf(PART_FMPAC, 0) && partOf(PART_SCCI, 0));

	strcpy(m->name, "vuvo");
	m->board.type = want == 3 ? BOARD_MSX_T9769B : want == 2 ? BOARD_MSX_S3527 : BOARD_MSX;
	m->slot[3].subslotted = 1;
	m->cart[0].slot = 1;
	m->cart[1].slot = 2;
	m->video.vdpVersion = want == 3 ? VDP_V9958 : want == 2 ? VDP_V9938 : VDP_TMS99x8A;
	m->video.vramSize = want == 1 ? 0x4000 : 0x20000;
	m->audio.psgpan[0] = 0;
	m->audio.psgpan[1] = -1;
	m->audio.psgpan[2] = 1;
	/* With a clock the disk ROM does not ask for the date every time. */
	m->cmos.enable = want > 1 || disk;
	m->cpu.freqZ80 = 3579545;
	m->cpu.freqR800 = 7159090;
	m->fdc.enabled = disk;
	m->fdc.count = disk ? 1 : 0;
	/* What boardSetMachine wants to know of the memory. */
	m->slotInfoCount = 1;
	m->slotInfo[0].romType = want == 1 ? RAM_NORMAL : RAM_MAPPER;
	m->slotInfo[0].slot = 3;
	m->slotInfo[0].pageCount = want == 1 ? 8 : 64;
	return want;
}

/* What was built, for the states: another computer cannot go on from them. */
UInt32 machineBuilt(void) {
	return made.kind | made.ramAt << 2 | (made.main != NULL) << 4 | (disksCount() > 0) << 5 | (partOf(PART_FMPAC, 0) != NULL) << 6
		| (partOf(PART_SCCI, 0) != NULL) << 7 | (partOf(PART_AUDIO, 0) != NULL) << 8 | (partOf(PART_MOON, 0) != NULL) << 9
		| (partOf(PART_GM2, 0) != NULL) << 10 | (partOf(PART_DOS2, 0) != NULL) << 11 | made.driveOut << 12;
}

int machineInitialize(Machine* m, UInt8** ram, UInt32* ramSize, UInt32* ramStart) {
	const Part *game = partOf(PART_GAME, 0), *second = partOf(PART_SLOT2, 0), *fm = partOf(PART_FMPAC, 0), *p;
	const int kind = made.kind;
	/* C-BIOS looks for its second ROM and its memory where its own machines have them. */
	const int cbios = !made.main, ramAt = made.ramAt, subAt = ramAt ? 0 : 1, diskAt = ramAt > 1 ? 1 : 2, fmAt = ramAt == 3 ? 2 : 3;
	int ok = 1, free2 = !second, free1 = !game && !made.driveOut;
	(void)m;
	*ramStart = 0;

	ok &= romMapperMsxPrnCreate();
	/* At 0 from the start, the MSX2+ ROMs of Panasonic and Sanyo take it for a restart and go straight to the
	 * game instead of showing the logo of the computer for four seconds. */
#ifndef F4KIND
#define F4KIND 0
#endif
	if (kind == 3) ok &= romMapperF4deviceCreate(F4KIND);
	memcpy(bios, !cbios ? made.main->data : kind == 3 ? cbios_main_msx2p : kind == 2 ? cbios_main_msx2 : cbios_main_msx1, 0x8000);
	/* Computers sold in Europe, and C-BIOS, start with 50 pictures a second, which makes nearly every
	 * game slow: the games were made for 60. A game can still ask for 50. */
	if (kind > 1) bios[0x2b] &= 0x7f;
	ok &= romMapperNormalCreate("bios", bios, 0x8000, 0, 0, 0);
	if (cbios) {
		ok &= romMapperNormalCreate("logo", (UInt8*)(kind == 3 ? cbios_logo_msx2p : kind == 2 ? cbios_logo_msx2 : cbios_logo_msx1), 0x4000, 0, 0, 4);
		if (kind > 1) ok &= romMapperNormalCreate("sub", (UInt8*)cbios_sub, 0x4000, 3, subAt, 0);
	} else {
		if (made.sub) ok &= plug(made.sub, 3, subAt, 0, "sub");
		if (kind == 3 && made.sub->size <= 0x4000 && (p = partOf(PART_KANJI_DRIVER, 0)) && p->size == 0x8000) ok &= plug(p, 3, subAt, 2, "kanji");
		else if (kind == 3 && made.sub->size <= 0x4000) {
			/* The logo calls the kanji driver. Where the player has none, the call comes straight back (RET)
			 * instead of running through empty memory for seconds, or for ever when a key was pressed. */
			static UInt8 back[0x8000];
			memset(back, 0xc9, sizeof(back));
			ok &= romMapperNormalCreate("nokanji", back, sizeof(back), 3, subAt, 2);
		}
	}
	if ((p = partOf(PART_KANJI, 0))) ok &= romMapperKanjiCreate((UInt8*)p->data, p->size);
	if (kind == 1) ok &= ramNormalCreate(0x10000, 3, ramAt, 0, ram, ramSize);
	else ok &= ramMapperCreate(0x80000, 3, ramAt, 0, ram, ramSize);
	if (disksCount()) ok &= made.driveOut ? drive(1, 0) : drive(3, diskAt);

	const Part* master = partOf(PART_GM2, 0);
	if (game) ok &= cartridge(master ? 2 : 1, "game", game->data, game->size, 0);
	if (master) {
		if (!game || second || master->size != 0x20000) return 0;
		ok &= cartridge(1, "master", master->data, master->size, ROM_GAMEMASTER2);
	}
	if ((p = partOf(PART_DOS2, 0))) {
		if (!disksCount() || game || second || p->size != 0x10000) return 0;
		ok &= cartridge(1, "dos2", p->data, p->size, ROM_MSXDOS2);
	}
	if (second) ok &= cartridge(2, "second", second->data, second->size, 0);
	/* FM sound: the FM-PAC in a free slot, else the FM ROM inside the computer. */
	if (fm && fm->size == 0x10000 && (free2 || free1)) ok &= romMapperFMPACCreate("fmpac", (UInt8*)fm->data, fm->size, free2 ? 2 : 1, 0, 2);
	else if ((p = partOf(PART_MUSIC, 0)) && p->size == 0x4000) ok &= romMapperMsxMusicCreate("music", (UInt8*)p->data, p->size, 3, fmAt, 2);
	else if (kind == 3) ok &= romMapperMsxMusicCreate("music", (UInt8*)cbios_music, 0x4000, 3, fmAt, 2);
	if (partOf(PART_SCCI, 0)) {
		int slot = free2 && !fm ? 2 : free1 ? 1 : 0;
		ok &= slot && romMapperSCCplusCreate("scci", NULL, 0, slot, 0, 2, SCCP_EXTENDED);
	}
	if ((p = partOf(PART_AUDIO, 0)) || (p = partOf(PART_MOON, 0))) {
		if (!free2 || fm || partOf(PART_SCCI, 0)) return 0;
		if (p->role == PART_AUDIO && (p->size == 0x4000 || p->size == 0x8000)) ok &= plug(p, 2, 0, 2, "audio");
		ok &= vuvoSound(p);
	}
	g_mainRam = *ram;
	g_mainRamSize = *ramSize;
	return ok;
}

void machineLoadState(Machine* m) { (void)m; }
void machineSaveState(Machine* m) { (void)m; }
void machineDestroy(Machine* m) { (void)m; }
Machine* machineCreate(const char* name) { (void)name; return NULL; }

/* MegaromCartridge.h: cartridges are in before the power comes on, never changed while it is. */
void cartridgeSetSlotInfo(int cart, int slot, int sslot) { (void)cart; (void)slot; (void)sslot; }
int cartridgeInsert(int cart, RomType type, const char* name, const char* zip) { (void)cart; (void)type; (void)name; (void)zip; return 0; }
