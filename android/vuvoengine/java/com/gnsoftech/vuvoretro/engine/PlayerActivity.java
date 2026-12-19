// VuvoRetro Engine - WebView play screen for the web engines (every system except PSP).
// Copyright (C) 2026 GNSOFTECH. GNU General Public License 3.0 or later.
package com.gnsoftech.vuvoretro.engine;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.ClipData;
import android.content.Intent;
import android.content.res.AssetManager;
import android.database.Cursor;
import android.net.Uri;
import android.media.AudioAttributes;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.os.Build;
import android.os.Bundle;
import android.provider.OpenableColumns;
import android.util.Log;
import android.view.View;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.window.OnBackInvokedDispatcher;

import androidx.webkit.WebMessageCompat;
import androidx.webkit.WebMessagePortCompat;
import androidx.webkit.WebViewCompat;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import org.ppsspp.ppsspp.R;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * Shows assets/player/play.html. The page reads the request at {@code vr/request.json} and the
 * handed-over files at {@code vr/file/N}; nothing else outside the packaged player files is served.
 * The URIs come from EngineActivity with read permission granted by the VuvoRetro app.
 */
public class PlayerActivity extends Activity {
	static final String EXTRA_TITLE = "com.gnsoftech.vuvoretro.engine.extra.TITLE";
	static final String EXTRA_ENTRY = "com.gnsoftech.vuvoretro.engine.extra.ENTRY";
	/** 1-based position of the game inside a ZIP (0 = the file itself is the game). */
	static final String EXTRA_MEMBER = "com.gnsoftech.vuvoretro.engine.extra.MEMBER";
	/** Byte position of the game inside the file (several games in one file). */
	static final String EXTRA_OFFSET = "com.gnsoftech.vuvoretro.engine.extra.OFFSET";
	/** The file was checked as a bundle of several games (guessed boundaries). */
	static final String EXTRA_BUNDLE = "com.gnsoftech.vuvoretro.engine.extra.BUNDLE";
	/** Arcade set name to start when the handed ZIPs hold more than one. */
	static final String EXTRA_SET = "com.gnsoftech.vuvoretro.engine.extra.SET";
	private static final String TAG = "VuvoRetroEngine";
	static final String ROOT = "https://appassets.androidplatform.net/";
	static final String PAGE = ROOT + "player/play.html";

	/** Play screens alive now: a backup or restore waits until the game is closed. */
	static int open;

	private final List<Uri> files = new ArrayList<>();
	private final Set<String> packaged = new HashSet<>();
	private String request = "{}";
	private WebView web;
	private Vibrator buzzer;
	private static final AudioAttributes GAME_BUZZ = new AudioAttributes.Builder()
			.setUsage(AudioAttributes.USAGE_GAME).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build();
	/** Native bsnes for SNES games, or null when this phone's WebView cannot pass binary messages. */
	private NativeSnes snes;
	/** Game sound through an Android AudioTrack (output.js posts it), or null without binary messages. */
	private NativeAudio audio;

	@SuppressLint("SetJavaScriptEnabled")
	@Override
	protected void onCreate(Bundle savedInstanceState) {
		super.onCreate(savedInstanceState);
		open++;
		// Android 13+: the system no longer calls onBackPressed (always so from Android 16 on).
		if (Build.VERSION.SDK_INT >= 33) getOnBackInvokedDispatcher()
				.registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::back);
		getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
		try {
			request = describe(getContentResolver(), getIntent(), files);
		} catch (Exception e) {
			Log.w(TAG, "bad play request: " + e);
			finish();
			return;
		}
		listAssets(getAssets(), "player", packaged);
		buzzer = getSystemService(Vibrator.class);
		web = new WebView(this);
		// No white frame before the page paints; the page itself starts dark.
		web.setBackgroundColor(android.graphics.Color.rgb(5, 7, 12));
		WebSettings s = web.getSettings();
		s.setJavaScriptEnabled(true);
		s.setDomStorageEnabled(true);
		s.setDatabaseEnabled(true);
		s.setAllowFileAccess(false);
		s.setAllowContentAccess(false);
		s.setMediaPlaybackRequiresUserGesture(false);
		s.setSupportMultipleWindows(false);
		if (NativeSnes.supported()) snes = new NativeSnes();
		if (NativeAudio.supported()) audio = new NativeAudio();
		if (snes != null && audio != null) {
			snes.sound(audio);
			NativeSnes core = snes;
			audio.onStop(core::pause);
		}
		web.addJavascriptInterface(new Bridge(), "VuvoRetroEngine");
		web.setWebViewClient(new Page());
		// A held game button must not become a long press (selection, menu, drag): it cancels every touch.
		web.setLongClickable(false);
		web.setOnLongClickListener(v -> true);
		web.setHapticFeedbackEnabled(false);
		web.setSystemUiVisibility(View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
				| View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY | View.SYSTEM_UI_FLAG_LAYOUT_STABLE);
		setContentView(web);
		web.loadUrl(PAGE);
	}

	/** The request the page sees: system, title, entry index and the file names and sizes, no URIs. */
	static String describe(android.content.ContentResolver resolver, Intent intent, List<Uri> files) throws JSONException {
		Uri main = intent.getData();
		String builtin = intent.getStringExtra(EngineActivity.EXTRA_BUILTIN);
		if (builtin != null && !EngineActivity.BUILTIN.matcher(builtin).matches()) throw new IllegalArgumentException("builtin");
		if (main == null && builtin == null) throw new IllegalArgumentException("no game");
		if (main != null) files.add(main);
		ClipData clip = main == null ? null : intent.getClipData();
		if (clip != null) {
			for (int i = 0; i < clip.getItemCount(); i++) {
				Uri u = clip.getItemAt(i).getUri();
				if (u != null && !u.equals(main)) files.add(u);
			}
		}
		JSONArray list = new JSONArray();
		for (Uri u : files) {
			if (!"content".equals(u.getScheme())) throw new IllegalArgumentException("not a content URI");
			String name = "game";
			long size = -1;
			try (Cursor c = resolver.query(u, new String[]{OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE}, null, null, null)) {
				if (c != null && c.moveToFirst()) {
					if (!c.isNull(0)) name = c.getString(0);
					if (!c.isNull(1)) size = c.getLong(1);
				}
			}
			list.put(new JSONObject().put("name", name).put("size", size));
		}
		return new JSONObject()
				.put("version", 1)
				.put("system", intent.getStringExtra(EngineActivity.EXTRA_SYSTEM))
				.put("title", intent.getStringExtra(EXTRA_TITLE))
				.put("entry", intent.getIntExtra(EXTRA_ENTRY, 0))
				.put("member", intent.getIntExtra(EXTRA_MEMBER, 0))
				.put("offset", intent.getLongExtra(EXTRA_OFFSET, -1))
				.put("bundle", intent.getBooleanExtra(EXTRA_BUNDLE, false))
				.put("set", intent.getStringExtra(EXTRA_SET))
				.put("builtin", builtin)
				.put("files", list).toString();
	}

	static void listAssets(AssetManager assets, String dir, Set<String> packaged) {
		try {
			String[] names = assets.list(dir);
			if (names == null) return;
			for (String n : names) {
				String path = dir + "/" + n;
				String[] sub = assets.list(path);
				if (sub != null && sub.length > 0) listAssets(assets, path, packaged);
				else packaged.add(path);
			}
		} catch (IOException e) {
			Log.w(TAG, "asset list: " + e);
		}
	}

	static WebResourceResponse response(String mime, int code, InputStream body) {
		Map<String, String> headers = new HashMap<>();
		headers.put("Cache-Control", "no-store");
		return new WebResourceResponse(mime, code == 200 ? "UTF-8" : null, code, code == 200 ? "OK" : "Forbidden", headers, body);
	}

	static String mimeOf(String path) {
		if (path.endsWith(".js")) return "application/javascript";
		if (path.endsWith(".css")) return "text/css";
		if (path.endsWith(".html")) return "text/html";
		if (path.endsWith(".json")) return "application/json";
		return "application/octet-stream";
	}

	private final class Page extends WebViewClient {
		@Override
		public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest r) {
			String url = r.getUrl().toString();
			WebResourceResponse denied = response("text/plain", 403, new ByteArrayInputStream(new byte[0]));
			if (!"GET".equals(r.getMethod()) || !url.startsWith(ROOT)) return denied;
			String path = url.substring(ROOT.length());
			try {
				if (path.equals("vr/request.json")) {
					return response("application/json", 200, new ByteArrayInputStream(request.getBytes(StandardCharsets.UTF_8)));
				}
				if (path.startsWith("vr/file/")) {
					int n = Integer.parseInt(path.substring("vr/file/".length()));
					if (n < 0 || n >= files.size()) return denied;
					// Large reads: the folder provider is slow with the WebView's small chunks.
					InputStream raw = getContentResolver().openInputStream(files.get(n));
					InputStream in = raw == null ? null : new java.io.BufferedInputStream(raw, 1 << 20);
					return in == null ? denied : response("application/octet-stream", 200, in);
				}
				if (!packaged.contains(path)) return denied;
				return response(mimeOf(path), 200, getAssets().open(path));
			} catch (NumberFormatException | IOException | SecurityException e) {
				Log.w(TAG, "serve " + path + ": " + e);
				return denied;
			}
		}

		@Override
		public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest r) {
			return true;  // no navigation away from the player
		}

		@Override
		public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
			Log.w(TAG, "play page gone, crashed: " + detail.didCrash());
			crashed();
			return true;
		}
	}

	/** level: 0 pad direction, 1 button, 2 and 3 the same when the player chose strong. */
	static void buzz(Vibrator v, int level) {
		if (v == null || !v.hasVibrator() || level < 0 || level > 3) return;
		// A motor without strength control (the A31) needs time to spin up and a button press
		// hides a short buzz: a few milliseconds are never felt (the phone's own key feedback is 45 ms).
		boolean fine = v.hasAmplitudeControl();
		int ms = fine ? new int[]{14, 20, 22, 30}[level] : new int[]{35, 55, 50, 75}[level];
		int amplitude = fine ? new int[]{90, 140, 170, 230}[level] : VibrationEffect.DEFAULT_AMPLITUDE;
		try { v.vibrate(VibrationEffect.createOneShot(ms, amplitude), GAME_BUZZ); } catch (RuntimeException ignored) {}
	}

	/** Calls from the page. */
	private final class Bridge {
		/** True when SNES games run on the native core (snes-native.js asks before the engine registers). */
		@JavascriptInterface
		public boolean snesNative() {
			return snes != null;
		}

		/** Sends the page a new message port to the native SNES core ("vuvo-snes-port" message). */
		@JavascriptInterface
		public void snesPort() {
			runOnUiThread(() -> {
				if (web == null || snes == null) return;
				WebMessagePortCompat[] pair = WebViewCompat.createWebMessageChannel(web);
				snes.adopt(pair[0]);
				WebViewCompat.postWebMessage(web, new WebMessageCompat("vuvo-snes-port", new WebMessagePortCompat[]{pair[1]}),
						Uri.parse(ROOT.substring(0, ROOT.length() - 1)));
			});
		}

		/** True when game sound goes to Android (output.js asks before making a WebAudio context). */
		@JavascriptInterface
		public boolean audioNative() {
			return audio != null;
		}

		/**
		 * A short buzz under the finger when a touch button goes down (2026-12-18). The vibrator itself,
		 * not the screen's touch feedback (too faint or ignored on some phones); see the levels below.
		 */
		@JavascriptInterface
		public void haptic(int level) {
			buzz(buzzer, level);
		}

		/** Sends the page a new message port for game sound ("vuvo-audio-port" message). */
		@JavascriptInterface
		public void audioPort() {
			runOnUiThread(() -> {
				if (web == null || audio == null) return;
				WebMessagePortCompat[] pair = WebViewCompat.createWebMessageChannel(web);
				audio.adopt(pair[0]);
				WebViewCompat.postWebMessage(web, new WebMessageCompat("vuvo-audio-port", new WebMessagePortCompat[]{pair[1]}),
						Uri.parse(ROOT.substring(0, ROOT.length() - 1)));
			});
		}

		@JavascriptInterface
		public void close() {
			runOnUiThread(() -> {
				finish();
				overridePendingTransition(android.R.anim.fade_in, android.R.anim.fade_out);
			});
		}
	}

	@Override
	public void onBackPressed() {
		back();
	}

	/** Back first closes the page's menu, or saves and leaves the game; without a page it closes the screen. */
	private void back() {
		if (web != null) web.evaluateJavascript("window.VuvoRetroPlay && window.VuvoRetroPlay.back()", v -> {
			if (!"true".equals(v)) finish();
		});
		else finish();
	}

	/** The engine stopped (memory, a faulty game): say so instead of silently dropping back to the list. */
	private void crashed() {
		release();
		if (isFinishing() || isDestroyed()) return;
		setContentView(EngineActivity.screen(this, getString(R.string.vr_engine_crashed),
				EngineActivity.button(this, R.string.vr_engine_again, this::recreate),
				EngineActivity.button(this, R.string.vr_engine_back, this::finish)));
	}

	@Override
	protected void onPause() {
		super.onPause();
		if (web != null) web.evaluateJavascript("window.VuvoRetroPlay && window.VuvoRetroPlay.background()", null);
	}

	@Override
	protected void onDestroy() {
		open--;
		release();
		super.onDestroy();
	}

	private void release() {
		if (snes != null) {
			snes.close();
			snes = null;
		}
		if (audio != null) {
			audio.close();
			audio = null;
		}
		if (web != null) {
			web.destroy();
			web = null;
		}
	}
}
