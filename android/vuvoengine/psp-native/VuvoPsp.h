// VuvoRetro Engine - the PSP game under VuvoRetro's own play screen.
// Copyright (C) 2026 GNSOFTECH. GNU General Public License 2.0 or later, like PPSSPP itself.
//
// PspActivity lays the play page every other system uses (buttons, top bar, "Saves and settings")
// over PPSSPP's picture. While it is on, PPSSPP's own menus, prompts and touch controls stay away:
// EmuScreen tells this file when a game has booted or failed, and the page asks for the rest
// (buttons, pause, save states, a few settings) through com.gnsoftech.vuvoretro.engine.PspCore.
#pragma once

#include <string>
#include <string_view>

namespace VuvoPsp {
#ifdef __ANDROID__
	// True while a game runs under VuvoRetro's play screen.
	bool Active();

	// From EmuScreen, on the main (render) thread.
	void OnBooted(bool reset);
	void OnBootError(std::string_view message);
	// PPSSPP wanted its pause menu (a gamepad's menu button): the page opens its own instead.
	void AskMenu();
#else
	inline bool Active() { return false; }
	inline void OnBooted(bool) {}
	inline void OnBootError(std::string_view) {}
	inline void AskMenu() {}
#endif
}
