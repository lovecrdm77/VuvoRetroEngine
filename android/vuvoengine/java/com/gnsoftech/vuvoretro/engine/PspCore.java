// VuvoRetro Engine - calls into PPSSPP for VuvoRetro's own PSP play screen (psp-native/VuvoPsp.cpp).
// Copyright (C) 2026 GNSOFTECH. GNU General Public License 2.0 or later.
package com.gnsoftech.vuvoretro.engine;

/** The library is loaded by PpssppActivity, which PspActivity extends. */
final class PspCore {
	private PspCore() {}

	/** A play screen is about to open a game: forget the last one. */
	static native void begin();
	/** PPSSPP has read its settings: put in what the play page needs. */
	static native void settings();
	static native void audio(boolean play);
	static native void end();
	/** JSON: phase (boot, ready, stopped, error), boots, paused, restoreFailed, menu, error, prefix, effect, quality, skip. */
	static native String state();
	/** Asks for pause, resume, save, load, reset, mute, effect, quality or skip; the number is for {@link #answer}. */
	static native int ask(String what, String value);
	/** "" while it waits, then "ok" or "no:why", once. */
	static native String answer(int id);
	/** Leave the continue save as it is when the screen goes away. */
	static native void keepAuto(boolean keep);
	static native void input(int mask, float x, float y);
	/** The picture's centre and scale, relative to the whole screen. */
	static native void place(float x, float y, float scale);
	/** Stops the game and writes the continue save; waits for it at most this long. */
	static native boolean leaving(int waitMs);
}
