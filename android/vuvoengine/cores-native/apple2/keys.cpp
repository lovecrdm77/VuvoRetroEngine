// VuvoRetro Engine: the keyboard and the joystick of the Apple II (in place of AppleWin's Keyboard.cpp
// and Joystick.cpp, whose save format is kept). Copyright (C) 2026 GNSOFTECH. GPL-3.0-or-later.
#include "StdAfx.h"
#include "Keyboard.h"
#include "Joystick.h"
#include "Memory.h"
#include "CPU.h"
#include "YamlHelper.h"
#include "CopyProtectionDongles.h"
#include "input.h"

// The latch holds the last key; bit 7 says that nobody took it yet. A key held down comes again after
// half a second, 15 times a second, as on the IIe.
static BYTE latch;
static bool waiting, anyDown, capsLock = true;
static int held = -1, heldFor;

void keyboardTick(int ascii, bool down) {
	anyDown = down;
	if (ascii < 0) { held = -1; return; }
	if (ascii == held && (++heldFor < 32 || heldFor % 4)) return;
	if (ascii != held) heldFor = 0;
	held = ascii;
	latch = (BYTE)ascii;
	waiting = true;
}
bool keyWaits() { return waiting; }
BYTE KeybGetKeycode() { return latch; }
BYTE KeybReadData() { return latch | (waiting ? 0x80 : 0); }
BYTE KeybClearStrobe() { const BYTE was = KeybReadData(); waiting = false; return was; }
BYTE KeybReadFlag() { waiting = false; return latch | (anyDown ? 0x80 : 0); }
void KeybReset() { latch = 0; waiting = false; held = -1; }
bool KeybGetCapsStatus() { return capsLock; }
bool KeybGetShiftStatus() { return false; }
bool KeybGetAltStatus() { return false; }
bool KeybGetCtrlStatus() { return false; }
void KeybSetAltGrSendsWM_CHAR(bool) {}
void KeybSetCapsLock(bool state) { capsLock = state; }
void KeybSaveSnapshot(YamlSaveHelper& out) {
	YamlSaveHelper::Label state(out, "%s:\n", "Keyboard");
	out.SaveHexUint8("Last Key", latch);
	out.SaveBool("Key Waiting", waiting);
}
void KeybLoadSnapshot(YamlLoadHelper& in, UINT version) {
	if (!in.GetSubMap("Keyboard")) return;
	KeybReset();
	latch = (BYTE)in.LoadUint("Last Key");
	if (version >= 2) waiting = in.LoadBool("Key Waiting");
	in.PopMap();
}

// One joystick: each axis is a timer that runs 11 cycles a step after $C070 was touched.
static unsigned __int64 started, asked;
static int axis[2] = {128, 128};
static bool button[3];
void joystickSet(int x, int y, bool b0, bool b1) {
	axis[0] = x;
	axis[1] = y;
	button[0] = b0;
	button[1] = b1;
}
// A game that looked at the sticks in the last two seconds is played with them, any other with keys.
bool joystickUsed() { return asked && g_nCumulativeCycles - asked < 2 * 1020484; }
BYTE __stdcall JoyReadButton(WORD, WORD address, BYTE, BYTE, ULONG cycles) {
	const int n = (address & 0xff) - 0x61;
	const int dongle = n == 0 ? CopyProtectionDonglePB0() : n == 1 ? CopyProtectionDonglePB1() : CopyProtectionDonglePB2();
	return MemReadFloatingBus(dongle >= 0 ? dongle : n >= 0 && n < 3 && button[n], cycles);
}
BYTE __stdcall JoyReadPosition(WORD, WORD address, BYTE, BYTE, ULONG cycles) {
	CpuCalcCycles(cycles);
	asked = g_nCumulativeCycles;
	const int n = address & 3, dongle = CopyProtectionDonglePDL(n);
	bool on = true;  // nothing plugged in
	const int at = dongle >= 0 ? dongle : n < 2 ? axis[n] : -1;
	// 287 at the end of the way: some games count further than 255 (from KEGS, as in AppleWin).
	if (at >= 0) on = g_nCumulativeCycles <= started + (unsigned __int64)((at >= 255 ? 287 : at) * 2816.0 / 255);
	return MemReadFloatingBus(on, cycles);
}
void JoyResetPosition(ULONG cycles) {
	CpuCalcCycles(cycles);
	started = g_nCumulativeCycles;
}
void JoyportControl(const UINT) {}
void JoySetTrim(short, bool) {}
short JoyGetTrim(bool) { return 0; }
void JoySetJoyType(UINT, uint32_t) {}
uint32_t JoyGetJoyType(UINT) { return 0; }
void JoyReset() {}
void JoySetHookAltKeys(bool) {}
void JoySetButtonVirtualKey(UINT, UINT) {}
void JoySaveSnapshot(YamlSaveHelper&) {}
void JoyLoadSnapshot(YamlLoadHelper& in, UINT) { if (in.GetSubMap("Joystick")) in.PopMap(); started = asked = 0; }
