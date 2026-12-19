// VuvoRetro Engine - runs the games the VuvoRetro app hands over.
// Copyright (C) 2026 GNSOFTECH. GNU General Public License 3.0 or later (see LICENSE.TXT and VUVORETRO-ENGINE.md).
package com.gnsoftech.vuvoretro.engine;

import android.app.Activity;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Bundle;
import android.provider.OpenableColumns;
import android.util.Log;
import android.view.Gravity;
import android.view.View;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;

import org.ppsspp.ppsspp.PpssppActivity;
import org.ppsspp.ppsspp.R;

/**
 * Entry point of the engine app.
 *
 * Launcher: shows what the app is, backs its saves up and shows where its source is.
 * {@link #ACTION_PLAY}: data = content URI of one game file (read permission granted by the caller),
 * extra {@link #EXTRA_SYSTEM} = system id. "psp" goes to {@link PspActivity}; the others go to
 * {@link PlayerActivity}. ClipData may carry more files (arcade parent, BIOS and device ZIPs),
 * extras TITLE (shown name) and ENTRY (which candidate of a multi-game file).
 */
public class EngineActivity extends Activity {
	public static final String ACTION_PLAY = "com.gnsoftech.vuvoretro.engine.action.PLAY";
	public static final String EXTRA_SYSTEM = "com.gnsoftech.vuvoretro.engine.extra.SYSTEM";
	/** A demo or example packed in this app ("demo:SHA256", "starlane", "arcade-example"); then no data. */
	public static final String EXTRA_BUILTIN = "com.gnsoftech.vuvoretro.engine.extra.BUILTIN";
	static final java.util.regex.Pattern BUILTIN = java.util.regex.Pattern.compile("demo:[0-9a-f]{64}|starlane|arcade-example");
	private static final String TAG = "VuvoRetroEngine";
	/** Systems played by the WebView player (assets/player). */
	static final java.util.Set<String> WEB_SYSTEMS = new java.util.HashSet<>(java.util.Arrays.asList(
			"gba", "gb", "gbc", "nes", "snes", "sms", "gg", "nds", "arcade"));

	static final String SOURCE = "https://github.com/lovecrdm77/VuvoRetroEngine";
	private static final long HOMEBREW_MAX = 48L << 20;
	private SaveBackup saves;

	@Override
	protected void onCreate(Bundle savedInstanceState) {
		super.onCreate(savedInstanceState);
		Intent intent = getIntent();
		if (savedInstanceState == null && intent != null && ACTION_PLAY.equals(intent.getAction())) {
			if (play(intent)) {
				finish();
				// A pass-through screen: no slide, no flash between VuvoRetro and the game.
				overridePendingTransition(android.R.anim.fade_in, 0);
				return;
			}
			setContentView(screen(this, getString(R.string.vr_engine_unsupported)));
			return;
		}
		saves = new SaveBackup(this);
		setContentView(screen(this, getString(R.string.vr_engine_about),
				button(this, R.string.vr_saves_backup, saves::backup),
				button(this, R.string.vr_saves_restore, saves::restore),
				button(this, R.string.vr_engine_source, () -> {
					try { startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(SOURCE))); }
					catch (RuntimeException noBrowser) { Log.w(TAG, "no browser"); }
				})));
	}

	@Override
	protected void onActivityResult(int code, int status, Intent data) {
		super.onActivityResult(code, status, data);
		if (saves != null) saves.result(code, status, data);
	}

	@Override
	protected void onDestroy() {
		if (saves != null) saves.close();
		super.onDestroy();
	}

	/**
	 * A homebrew program (PBP or ELF) reads the folder it lies in, and one granted file has none:
	 * it runs from a copy in the cache, which the next one replaces. Disc images stay where they are.
	 */
	private Uri homebrew(Uri game) {
		File dir = new File(getCacheDir(), "psp-home");
		File[] old = dir.listFiles();
		if (old != null) for (File f : old) f.delete();
		try (InputStream in = getContentResolver().openInputStream(game)) {
			byte[] head = new byte[4];
			if (in == null || in.read(head) != 4) return game;
			String kind = new String(head, StandardCharsets.ISO_8859_1);
			if (!kind.equals("\0PBP") && !kind.equals("\u007fELF")) return game;
			// PPSSPP tells homebrew apart by file name, so the copy keeps it.
			String name = "";
			try (Cursor c = getContentResolver().query(game, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
				if (c != null && c.moveToFirst() && !c.isNull(0)) name = c.getString(0);
			}
			name = name.replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]", "_");
			if (name.isEmpty() || name.startsWith(".")) name = "game" + name;
			if (!dir.isDirectory() && !dir.mkdirs()) return game;
			File copy = new File(dir, name);
			try (FileOutputStream out = new FileOutputStream(copy)) {
				out.write(head);
				byte[] b = new byte[1 << 16];
				long size = 4;
				for (int n; (n = in.read(b)) > 0; out.write(b, 0, n)) {
					// Larger ones are packed disc images, which PPSSPP reads by themselves.
					if ((size += n) > HOMEBREW_MAX) {
						copy.delete();
						return game;
					}
				}
			}
			return Uri.fromFile(copy);
		} catch (IOException | RuntimeException e) {
			Log.w(TAG, "PSP homebrew copy: " + e);
			return game;
		}
	}

	private boolean play(Intent request) {
		Uri game = request.getData();
		String system = request.getStringExtra(EXTRA_SYSTEM);
		String builtin = request.getStringExtra(EXTRA_BUILTIN);
		if (builtin != null && game == null && system != null && BUILTIN.matcher(builtin).matches() && WEB_SYSTEMS.contains(system)) {
			Intent web = new Intent(this, PlayerActivity.class);
			web.putExtra(EXTRA_SYSTEM, system);
			web.putExtra(EXTRA_BUILTIN, builtin);
			web.putExtra(PlayerActivity.EXTRA_TITLE, request.getStringExtra(PlayerActivity.EXTRA_TITLE));
			startActivity(web);
			return true;
		}
		if (game == null || !"content".equals(game.getScheme()) || system == null) {
			Log.w(TAG, "PLAY without a content URI or system");
			return false;
		}
		if ("psp".equals(system)) {
			usePrivateMemstick();
			Intent psp = new Intent(this, PspActivity.class);
			psp.setData(homebrew(game));
			psp.putExtra(EXTRA_SYSTEM, system);
			psp.putExtra(PlayerActivity.EXTRA_TITLE, request.getStringExtra(PlayerActivity.EXTRA_TITLE));
			// A game that ends itself closes the screen and returns to VuvoRetro instead of PPSSPP's own menu.
			psp.putExtra(PpssppActivity.ARGS_EXTRA_KEY, "--pause-menu-exit");
			psp.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
			startActivity(psp);
			return true;
		}
		if (!WEB_SYSTEMS.contains(system)) {
			Log.i(TAG, "system not in this build: " + system);
			return false;
		}
		Intent web = new Intent(this, PlayerActivity.class);
		web.setData(game);
		if (request.getClipData() != null) web.setClipData(request.getClipData());
		web.putExtra(EXTRA_SYSTEM, system);
		web.putExtra(PlayerActivity.EXTRA_TITLE, request.getStringExtra(PlayerActivity.EXTRA_TITLE));
		web.putExtra(PlayerActivity.EXTRA_ENTRY, request.getIntExtra(PlayerActivity.EXTRA_ENTRY, 0));
		web.putExtra(PlayerActivity.EXTRA_MEMBER, request.getIntExtra(PlayerActivity.EXTRA_MEMBER, 0));
		web.putExtra(PlayerActivity.EXTRA_OFFSET, request.getLongExtra(PlayerActivity.EXTRA_OFFSET, -1));
		web.putExtra(PlayerActivity.EXTRA_BUNDLE, request.getBooleanExtra(PlayerActivity.EXTRA_BUNDLE, false));
		web.putExtra(PlayerActivity.EXTRA_SET, request.getStringExtra(PlayerActivity.EXTRA_SET));
		web.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
		startActivity(web);
		return true;
	}

	/**
	 * PPSSPP asks where to keep PSP data on its first start, then opens its own menu instead of the game.
	 * The engine app keeps it in its own app folder (what PPSSPP's "Use App Private Data" choice writes),
	 * so a game from VuvoRetro starts right away. Saves go away with the app, like the other systems'.
	 */
	private void usePrivateMemstick() {
		File marker = new File(getFilesDir(), "memstick_dir.txt");
		if (marker.exists()) return;
		File dir = memstick(this);
		if (!dir.isDirectory() && !dir.mkdirs()) {
			Log.w(TAG, "no PSP data folder");
			return;
		}
		try (FileOutputStream out = new FileOutputStream(marker)) {
			out.write(dir.getAbsolutePath().getBytes(StandardCharsets.UTF_8));
		} catch (IOException e) {
			Log.w(TAG, "memstick_dir.txt: " + e);
			marker.delete();
		}
	}

	static File memstick(Activity owner) {
		File dir = owner.getExternalFilesDir(null);
		return dir == null ? new File(owner.getFilesDir(), "memstick") : dir;
	}

	/** A plain screen of this app: a text with buttons under it, clear of the system bars. */
	static View screen(Activity owner, CharSequence text, View... buttons) {
		int pad = (int) (24 * owner.getResources().getDisplayMetrics().density);
		TextView view = new TextView(owner);
		view.setTextSize(16);
		view.setGravity(Gravity.START);
		view.setText(text);
		LinearLayout column = new LinearLayout(owner);
		column.setOrientation(LinearLayout.VERTICAL);
		column.setPadding(pad, pad, pad, pad);
		column.addView(view, new LinearLayout.LayoutParams(-1, -2));
		for (View b : buttons) {
			LinearLayout.LayoutParams at = new LinearLayout.LayoutParams(-1, -2);
			at.topMargin = pad / 2;
			column.addView(b, at);
		}
		ScrollView scroll = new ScrollView(owner);
		scroll.setFitsSystemWindows(true);
		scroll.addView(column);
		return scroll;
	}

	static Button button(Activity owner, int text, Runnable action) {
		Button b = new Button(owner);
		b.setText(text);
		b.setAllCaps(false);
		b.setOnClickListener(v -> action.run());
		return b;
	}
}
