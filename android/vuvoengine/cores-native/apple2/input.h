// VuvoRetro Engine: what apple2.cpp tells keys.cpp. Copyright (C) 2026 GNSOFTECH. GPL-3.0-or-later.
#pragma once
void keyboardTick(int ascii, bool down);  // once a picture: the key that is down, -1 = none
void joystickSet(int x, int y, bool b0, bool b1);  // 0..255, 128 in the middle
bool joystickUsed();
