// VuvoRetro Engine: the files of one Apple II game, all of them in memory.
// Copyright (C) 2026 GNSOFTECH. GPL-3.0-or-later.
#pragma once
#include <cstddef>
#include <cstdint>
#include <string>
#include <vector>

// The numbers the page sends along with each file.
enum {
	PartDisk = 3,
	PartApple2 = 16, PartPlus, PartJPlus, PartE, PartEnhanced, PartVideo2, PartVideoJ, PartVideoE, PartDisk2, PartDisk2_13,
};
struct Part { int role, kind; const uint8_t* data; size_t size; };
const Part* partOf(int role, int nth = 0);
bool partsTake(const void* all, size_t size);  // keeps the pointers, not a copy
int partsSound();  // 0 Mockingboard, 1 two, 2 Phasor, 3 empty
int partsMachine();  // 0 = choose, 1 Apple II, 2 II Plus, 3 IIe, 4 IIe enhanced

// The disks: files "/1.woz", "/2.dsk" ... for AppleWin, and one empty disk behind them to save on.
int disksOpen();
int disksCount();
std::string diskName(int index);
int diskIndex(const std::string& name);
// What the game wrote on its disks, in pages of 256 bytes.
size_t savesSize();
void savesGet(uint8_t* out);
void savesSet(const uint8_t* in, size_t size);

// A state as AppleWin writes it: a text, kept here instead of in a file.
extern std::string stateText;
