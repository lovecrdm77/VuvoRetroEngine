// VuvoRetro Engine - Mega Drive (BlastEm), PC Engine (Geargrafx), PlayStation (PCSX ReARMed), MSX (blueMSX),
// Apple II (AppleWin) and DOS (DOSBox Pure) cores
// (libvuvocores.so, cores-native/).
// Copyright (C) 2026 GNSOFTECH. GNU General Public License 3.0 or later.
package com.gnsoftech.vuvoretro.engine;

import android.content.ContentResolver;
import android.database.Cursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;
import android.util.Log;

import java.io.IOException;
import java.util.List;
import java.util.function.Supplier;

/** The libretro cores; the request to open a game names the one to load. {@link NativeCore} runs them. */
final class NativeCores {
	private NativeCores() {}

	static final boolean LOADED;

	static {
		boolean ok = false;
		try {
			System.loadLibrary("vuvocores");
			ok = true;
		} catch (Throwable t) {
			Log.w("VuvoRetroCore", "no native cores: " + t);
		}
		LOADED = ok;
	}

	private static native byte[] call(byte[] request, byte[][] spare, byte[] sent);
	private static native void unload();
	/** The open files of the PlayStation or DOS game the next OPEN starts; the library closes them. */
	private static native void files(String[] names, int[] fds);

	private static final int OPEN = 1, PLAYSTATION = 3, DOS = 6;

	/** Opens the game's files where they are: a disc is never copied or read into memory. */
	private static void hand(ContentResolver resolver, List<Uri> uris) throws IOException {
		String[] names = new String[uris.size()];
		int[] fds = new int[names.length];
		int done = 0;
		try {
			for (; done < names.length; done++) {
				Uri u = uris.get(done);
				try (Cursor c = resolver.query(u, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
					names[done] = c != null && c.moveToFirst() && !c.isNull(0) ? c.getString(0) : "";
				}
				ParcelFileDescriptor file = resolver.openFileDescriptor(u, "r");
				if (file == null) throw new IOException("no file");
				if (file.getStatSize() < 0) {
					file.close();
					throw new IOException("not a plain file");  // a cloud stream has no places to jump to
				}
				fds[done] = file.detachFd();
			}
		} catch (IOException | RuntimeException e) {
			while (done > 0) ParcelFileDescriptor.adoptFd(fds[--done]).close();
			throw e;
		}
		files(names, fds);
	}

	/** game: the files of the game being opened, asked for only when it is a PlayStation or DOS game. */
	static NativeCore.Door door(ContentResolver resolver, Supplier<List<Uri>> game) {
		return new NativeCore.Door() {
			private boolean nds;
			private byte[][] spare;
			private byte[] sent;
			@Override public void sent(byte[] bytes) { sent = bytes; }
			@Override public byte[] call(byte[] request) {
				if (request.length >= 4 && request[0] == OPEN) {
					boolean next = request[1] == 7;
					if (nds != next) unload();
					nds = next;
					spare = new byte[8][];
					sent = null;
				}
				if (nds) return NativeNds.LOADED ? NativeNds.call(request, spare, sent) : new byte[]{1, 0, 0, 0};
				if (request.length > 1 && request[0] == OPEN && (request[1] == PLAYSTATION || request[1] == DOS)) {
					try {
						hand(resolver, game.get());
					} catch (IOException | RuntimeException e) {
						Log.w("VuvoRetroCore", "disc files: " + e.getClass().getSimpleName());
						return new byte[]{1, 0, 0, 0};
					}
				}
				return NativeCores.call(request, spare, sent);
			}
			@Override public void unload() {
				if (nds) { if (NativeNds.LOADED) NativeNds.unload(); }
				else NativeCores.unload();
				spare = null; sent = null; nds = false;
			}
			@Override public boolean isNds() { return nds; }
			@Override public int hz() { return 44100; }
		};
	}
}
