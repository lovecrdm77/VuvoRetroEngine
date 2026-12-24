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
import android.view.MotionEvent;
import android.content.res.Configuration;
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
	static final String EXTRA_MSX_GENERATION = "com.gnsoftech.vuvoretro.engine.extra.MSX_GENERATION";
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
	private static final int MAX_FILES = 128;  // as many as VuvoRetro sends at most
	private final java.util.concurrent.FutureTask<String> request =
			new java.util.concurrent.FutureTask<>(() -> describe(getContentResolver(), getIntent(), files));
	private WebView web;
    private PadEvents hardware;
    private void startPads() {
        if(web==null)return;
        if(hardware==null || !hardware.owns(web)){
            if(hardware!=null)hardware.stop();
            hardware=new PadEvents(web);
        }
        hardware.start();
    }
    @Override public boolean dispatchKeyEvent(android.view.KeyEvent event) {
        return (hardware!=null && hardware.key(event)) || super.dispatchKeyEvent(event);
    }
    @Override public boolean dispatchGenericMotionEvent(android.view.MotionEvent event) {
        return (hardware!=null && hardware.motion(event)) || super.dispatchGenericMotionEvent(event);
    }
	private final SteadyTouch touch = new SteadyTouch(super::dispatchTouchEvent);
	private Vibrator buzzer;
	private static final AudioAttributes GAME_BUZZ = new AudioAttributes.Builder()
			.setUsage(AudioAttributes.USAGE_GAME).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build();
	/** The core running in the app ("snes" or "cores"), made when the page asks for it; null otherwise. */
	private NativeCore core;
	private String coreKind;
	/** Game sound through an Android AudioTrack (output.js posts it), or null without binary messages. */
	private volatile NativeAudio audio;
	private volatile AudioInterrupt interruptions;
	private void interruptPlayback() {
		if (audio != null) audio.end(audio.ticket());
		interruptions.drop();
		if (core != null) core.pause();
		if (web != null) web.evaluateJavascript("window.VuvoRetroPlay && window.VuvoRetroPlay.background()", null);
	}

	@SuppressLint("SetJavaScriptEnabled")
	@Override
	protected void onCreate(Bundle savedInstanceState) {
		super.onCreate(savedInstanceState);
		open++;
		// Android 13+: the system no longer calls onBackPressed (always so from Android 16 on).
		if (Build.VERSION.SDK_INT >= 33) getOnBackInvokedDispatcher()
				.registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::back);
		getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
		// Beside the main thread: a game of many files asks its folder many times. The page waits for it.
		new Thread(request, "VuvoRetro-request").start();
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
		boolean quiet = getPackageName().endsWith(".p6test") &&
				getIntent().hasExtra(EngineActivity.EXTRA_BUILTIN) &&
				"vuvo-quiet-19".equals(getIntent().getStringExtra(EXTRA_TITLE));
		interruptions = new AudioInterrupt(this,this::interruptPlayback,!quiet);
		if (NativeAudio.supported()) audio = new NativeAudio(quiet);
		web.addJavascriptInterface(new Bridge(), "VuvoRetroEngine");
		web.setWebViewClient(new Page());
		// A held game button must not become a long press (selection, menu, drag): it cancels every touch.
		web.setLongClickable(false);
		web.setOnLongClickListener(v -> true);
		web.setHapticFeedbackEnabled(false);
		setContentView(web);
		PlayerBars.install(this, dp -> {
			if (keyboardInset == dp) return;
			keyboardInset = dp;
			if (web != null && PAGE.equals(web.getUrl())) applyKeyboardInset(web);
		});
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
		if (clip != null && clip.getItemCount() > MAX_FILES) throw new IllegalArgumentException("files");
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
				.put("fromStart", intent.getBooleanExtra("vuvo.fromStart", false))
				.put("system", intent.getStringExtra(EngineActivity.EXTRA_SYSTEM))
				.put("title", intent.getStringExtra(EXTRA_TITLE))
				.put("entry", intent.getIntExtra(EXTRA_ENTRY, 0))
				.put("msxGeneration", intent.getIntExtra(EXTRA_MSX_GENERATION, 0))
				.put("member", intent.getIntExtra(EXTRA_MEMBER, 0))
				.put("offset", intent.getLongExtra(EXTRA_OFFSET, -1))
				.put("bundle", intent.getBooleanExtra(EXTRA_BUNDLE, false))
				.put("set", intent.getStringExtra(EXTRA_SET))
				.put("builtin", builtin)
				.put("files", list).toString();
	}

	/** The first MiB of a file: enough to tell one disc from another. */
	static InputStream head(android.content.ContentResolver resolver, Uri file) throws IOException {
		try (InputStream in = resolver.openInputStream(file)) {
			if (in == null) throw new IOException("no file");
			byte[] b = new byte[1 << 20];
			int n = 0;
			for (int got; n < b.length && (got = in.read(b, n, b.length - n)) > 0; ) n += got;
			return new ByteArrayInputStream(b, 0, n);
		}
	}

	/** The last 256 KiB of a file: the list of a ZIP is there, with a checksum of everything in it. */
	static InputStream tail(android.content.ContentResolver resolver, Uri file) throws IOException {
		try (android.os.ParcelFileDescriptor fd = resolver.openFileDescriptor(file, "r")) {
			if (fd == null) throw new IOException("no file");
			try (java.io.FileInputStream in = new java.io.FileInputStream(fd.getFileDescriptor())) {
				java.nio.channels.FileChannel c = in.getChannel();
				java.nio.ByteBuffer b = java.nio.ByteBuffer.allocate((int) Math.min(1 << 18, c.size()));
				for (long at = c.size() - b.capacity(); b.hasRemaining(); ) {
					int n = c.read(b, at);
					if (n <= 0) throw new IOException("short file");
					at += n;
				}
				return new ByteArrayInputStream(b.array());
			}
		}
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
		if (path.endsWith(".webp")) return "image/webp";
		return "application/octet-stream";
	}

	private int keyboardInset;
	private void applyKeyboardInset(WebView view) {
		view.evaluateJavascript("document.documentElement.style.setProperty('--nav-bottom','" + keyboardInset + "px')",null);
	}

	private final class Page extends WebViewClient {
		@Override public void onPageFinished(WebView view,String url) {
            if(hardware!=null)hardware.refresh();
			if (PAGE.equals(url)) applyKeyboardInset(view);
		}
		@Override
		public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest r) {
			String url = r.getUrl().toString();
			WebResourceResponse denied = response("text/plain", 403, new ByteArrayInputStream(new byte[0]));
			if (!"GET".equals(r.getMethod()) || !url.startsWith(ROOT)) return denied;
			String path = url.substring(ROOT.length());
			try {
				if (path.equals("vr/request.json")) {
					try {
						return response("application/json", 200, new ByteArrayInputStream(request.get().getBytes(StandardCharsets.UTF_8)));
					} catch (java.util.concurrent.ExecutionException | InterruptedException e) {
						Log.w(TAG, "bad play request: " + e);
						return denied;
					}
				}
				boolean head = path.startsWith("vr/head/"), tail = path.startsWith("vr/tail/");
				if (head || tail || path.startsWith("vr/file/")) {
					int n = Integer.parseInt(path.substring("vr/file/".length()));
					if (n < 0 || n >= files.size()) return denied;
					if (tail) return response("application/octet-stream", 200, tail(getContentResolver(), files.get(n)));
					if (head) return response("application/octet-stream", 200, head(getContentResolver(), files.get(n)));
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
		@JavascriptInterface
		public void playedPicture(String data) {
			if (data == null || data.length() > 21848) return;
			try {
				byte[] bytes = android.util.Base64.decode(data, android.util.Base64.NO_WRAP);
				if (bytes.length > 16384) return;
				runOnUiThread(() -> {
					if (!isFinishing() && EngineActivity.mainApps(PlayerActivity.this).contains(getCallingPackage()))
						setResult(RESULT_OK, new Intent().putExtra("com.gnsoftech.vuvoretro.engine.extra.PLAYED", bytes));
				});
			} catch (IllegalArgumentException malformed) { /* optional thumbnail */ }
		}

		/** True when this kind of core runs in the app (native-cores.js asks before it registers the engines). */
		@JavascriptInterface
		public boolean coreNative(String kind) {
			if ("nds".equals(kind)) return NativeCore.supported() && NativeCores.LOADED && NativeNds.LOADED;
			return NativeCore.supported() && ("snes".equals(kind) ? NativeSnes.LOADED : "cores".equals(kind) && NativeCores.LOADED);
		}

		/** Sends the page a new message port to that core ("vuvo-core-port" message). */
		@JavascriptInterface
		public void corePort(String kind) {
			if (!coreNative(kind)) return;
			runOnUiThread(() -> {
				if (web == null) return;
				if (core != null && !kind.equals(coreKind)) {
					core.close();
					core = null;
				}
				if (core == null) {
					NativeCore made = core = new NativeCore("snes".equals(kind) ? NativeSnes.door() : NativeCores.door(getContentResolver(), () -> files), true);
					coreKind = kind;
					if (audio != null) {
						made.sound(audio);
						audio.onStop(made::pause);
					}
				}
				WebMessagePortCompat[] pair = WebViewCompat.createWebMessageChannel(web);
				core.adopt(pair[0]);
				WebViewCompat.postWebMessage(web, new WebMessageCompat("vuvo-core-port", new WebMessagePortCompat[]{pair[1]}),
						Uri.parse(ROOT.substring(0, ROOT.length() - 1)));
			});
		}

		/** True when game sound goes to Android (output.js asks before making a WebAudio context). */
		@JavascriptInterface
		public int audioBegin(boolean muted, boolean fast) {
			NativeAudio a = audio;
			if (a == null || !interruptions.take()) return 0;
			int id = a.begin(muted,fast);
			if (id == 0) interruptions.drop();
			return id;
		}
		@JavascriptInterface
		public void audioEnd(int id) { NativeAudio a = audio; if (a != null && id != 0 && a.ticket() == id) { a.end(id); interruptions.drop(); } }
		@JavascriptInterface
		public void audioMode(int id, boolean muted, boolean fast) { NativeAudio a = audio; if (a != null) a.mode(id,muted,fast); }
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
	public boolean dispatchTouchEvent(MotionEvent event) {
		return touch.dispatch(event);
	}

	@Override
	public void onConfigurationChanged(Configuration config) {
		super.onConfigurationChanged(config);
		PlayerBars.apply(this);
	}

	@Override
	public void onWindowFocusChanged(boolean focused) {
		super.onWindowFocusChanged(focused);
		if (focused) PlayerBars.apply(this);
		if (!focused) touch.flush();
	}

	@Override
	protected void onPause() {
        if(hardware!=null)hardware.stop();
		touch.flush();
		if (audio != null) audio.background(true);
		interruptions.drop();
		super.onPause();
		if (core != null) core.pause();
		if (web != null) web.evaluateJavascript("window.VuvoRetroPlay && window.VuvoRetroPlay.background()", null);
	}

	@Override
	protected void onResume() {
		super.onResume();
        startPads();
		if (audio != null) audio.background(false);
		PlayerBars.apply(this);
		if (web != null) web.evaluateJavascript("window.VuvoRetroPlay && window.VuvoRetroPlay.foreground()", null);
	}

	@Override
	protected void onDestroy() {
		open--;
		release();
		super.onDestroy();
	}

	private void release() {
		if (audio != null) audio.background(true);
		if (interruptions != null) interruptions.close();
		if (core != null) {
			core.close();
			core = null;
		}
		if (audio != null) {
			audio.close();
			audio = null;
		}
		if (web != null) {
			web.destroy();
			if(hardware!=null){hardware.stop();hardware=null;}
        web = null;
		}
	}
}
