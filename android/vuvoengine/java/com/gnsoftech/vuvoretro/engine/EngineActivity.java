// VuvoRetro Engine - runs the games the VuvoRetro app hands over.
// Copyright (C) 2026 GNSOFTECH. GNU General Public License 3.0 or later (see LICENSE.TXT and VUVORETRO-ENGINE.md).
package com.gnsoftech.vuvoretro.engine;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.util.Log;
import android.view.Gravity;
import android.widget.ScrollView;
import android.widget.TextView;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;

import org.ppsspp.ppsspp.PpssppActivity;
import org.ppsspp.ppsspp.R;

/**
 * Entry point of the engine app.
 *
 * Launcher: shows what the app is and where its source is.
 * {@link #ACTION_PLAY}: data = content URI of one game file (read permission granted by the caller),
 * extra {@link #EXTRA_SYSTEM} = system id. "psp" goes to the PPSSPP play screen; the others go to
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
			showText(getString(R.string.vr_engine_unsupported));
			return;
		}
		showText(getString(R.string.vr_engine_about));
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
			Intent psp = new Intent(this, PpssppActivity.class);
			psp.setData(game);
			// Leaving the game closes the PSP screen and returns to VuvoRetro instead of PPSSPP's own menu.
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
		File dir = getExternalFilesDir(null);
		if (dir == null) dir = new File(getFilesDir(), "memstick");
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

	private void showText(CharSequence text) {
		TextView view = new TextView(this);
		int pad = (int) (24 * getResources().getDisplayMetrics().density);
		view.setPadding(pad, pad, pad, pad);
		view.setTextSize(16);
		view.setGravity(Gravity.START);
		view.setText(text);
		ScrollView scroll = new ScrollView(this);
		scroll.addView(view);
		setContentView(scroll);
	}
}
