// SPDX-License-Identifier: GPL-3.0-or-later
package com.gnsoftech.vuvoretro.engine;

final class NativeNds {
	private NativeNds() {}
	static final boolean LOADED;
	static {
		boolean loaded = false;
		try {
			System.loadLibrary("vuvonds");
			loaded = true;
		} catch (UnsatisfiedLinkError e) {
			android.util.Log.w("VuvoRetroCore", "NDS native engine unavailable", e);
		}
		LOADED = loaded;
	}
	static native byte[] call(byte[] request, byte[][] spare, byte[] sent);
	static native void unload();
}
