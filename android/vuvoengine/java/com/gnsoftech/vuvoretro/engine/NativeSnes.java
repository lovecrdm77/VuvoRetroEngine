// VuvoRetro Engine - bsnes (libvuvosnes.so, snes-native/).
// Copyright (C) 2026 GNSOFTECH. GNU General Public License 3.0 or later.
package com.gnsoftech.vuvoretro.engine;

import android.util.Log;

/** The SNES core; {@link NativeCore} runs it. */
final class NativeSnes {
	private NativeSnes() {}

	static final boolean LOADED;

	static {
		boolean ok = false;
		try {
			System.loadLibrary("vuvosnes");
			ok = true;
		} catch (Throwable t) {
			Log.w("VuvoRetroCore", "no native SNES core: " + t);
		}
		LOADED = ok;
	}

	private static native byte[] call(byte[] request, byte[][] spare, byte[] sent);
	private static native void unload();
	/** Keeps the calling thread on the fastest cores; returns how many (0 = unchanged). */
	static native int fastCores();

	// The natives are static under these names in the built library; the interface needs its own methods.
	static NativeCore.Door door() {
		return new NativeCore.Door() {
			// One request in flight per port. A new game can have a different
			// port; never lend it the preceding game's reply storage.
			private byte[][] spare;
			private byte[] sent;
			@Override public void sent(byte[] bytes) { sent = bytes; }
			@Override public byte[] call(byte[] request) {
				if (request[0] == 1) { spare = new byte[8][]; sent = null; }
				return NativeSnes.call(request, spare, sent);
			}
			@Override public void unload() { spare = null; sent = null; NativeSnes.unload(); }
			/** vuvo.cpp sets Audio/Frequency 48000; the page's definition says the same. */
			@Override public int hz() { return 48000; }
		};
	}
}
