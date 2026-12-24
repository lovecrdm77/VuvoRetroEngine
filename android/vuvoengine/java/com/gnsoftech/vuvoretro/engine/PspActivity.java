// VuvoRetro Engine - PSP games on the same play screen as every other system.
// Copyright (C) 2026 GNSOFTECH. GNU General Public License 2.0 or later.
package com.gnsoftech.vuvoretro.engine;

import android.annotation.SuppressLint;
import android.content.pm.ActivityInfo;
import android.graphics.Color;
import android.os.Bundle;
import android.os.Vibrator;
import android.util.Log;
import android.view.MotionEvent;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import androidx.activity.OnBackPressedCallback;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import org.ppsspp.ppsspp.PpssppActivity;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.IOException;
import java.lang.ref.WeakReference;
import java.nio.charset.StandardCharsets;
import java.util.HashSet;
import java.util.Set;

/**
 * PPSSPP draws the game; a see-through assets/player/play.html lies over it with the buttons, the top
 * bar and "Saves and settings" of the other systems (web/psp-native.js drives PPSSPP through
 * {@link PspCore}). PPSSPP's own menus never show: back closes the page's menu, or saves and leaves.
 */
public class PspActivity extends PpssppActivity {
	private static final String TAG = "VuvoRetroEngine";
	/** PPSSPP's slot numbers for the page's slots: its 1, 2 and 3 are PPSSPP's first three. */
	private static final String[] SLOTS = {"auto", "1", "2", "3", "before", "mark1", "mark2", "mark3", "markundo"};
	private static final int[] SLOT_FILES = {9, 0, 1, 2, 8, 5, 6, 7, 4};
	/** Long enough for a save on a slow phone, short enough for the system's patience (5 seconds). */
	private static final int SAVE_WAIT_MS = 3000;

	/** PPSSPP runs one game: a play screen left behind (Home, then another game) closes when the next one opens. */
	private static WeakReference<PspActivity> current = new WeakReference<>(null);

	private final Set<String> packaged = new HashSet<>();
	private String request = "{}";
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
        if(hardware!=null && hardware.key(event))return true;
        android.view.InputDevice device=event.getDevice();
        if(web!=null && device!=null && !device.isVirtual() && device.getKeyboardType()==android.view.InputDevice.KEYBOARD_TYPE_ALPHABETIC
                && !event.isSystem())return web.dispatchKeyEvent(event);
        return super.dispatchKeyEvent(event);
    }
    @Override public boolean dispatchGenericMotionEvent(android.view.MotionEvent event) {
        return (hardware!=null && hardware.motion(event)) || super.dispatchGenericMotionEvent(event);
    }
	private AudioInterrupt interruptions;
	private volatile boolean foreground;
	private void interruptPlayback() {
		if (current.get() != this) return;
		PspCore.audio(false);
		if (interruptions != null) interruptions.drop();
		if (web != null) web.evaluateJavascript("window.VuvoRetroPlay && window.VuvoRetroPlay.background()",null);
	}
	private final SteadyTouch touch = new SteadyTouch(super::dispatchTouchEvent);
	private Vibrator buzzer;

	@Override
	public void onCreate(Bundle savedInstanceState) {
		PlayerActivity.open++;
		// Only the screen: PPSSPP itself goes on to the new game (its continue save was written on leaving).
		PspActivity before = current.get();
		if (before != null && !before.isFinishing()) before.finish();
		current = new WeakReference<>(this);
		PspCore.begin();
		super.onCreate(savedInstanceState);
		PspCore.settings();
		interruptions = new AudioInterrupt(this,this::interruptPlayback,true);
		getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
		try {
			// PPSSPP opens the file itself: the page needs only the name.
			request = new JSONObject().put("version", 1).put("system", "psp").put("files", new JSONArray())
					.put("fromStart", getIntent().getBooleanExtra("vuvo.fromStart", false)).putOpt("title", getIntent().getStringExtra(PlayerActivity.EXTRA_TITLE)).toString();
		} catch (JSONException e) {
			throw new IllegalStateException(e);
		}
		PlayerActivity.listAssets(getAssets(), "player", packaged);
		buzzer = getSystemService(Vibrator.class);
		addPage();
		PlayerBars.install(this);
		// Added after PPSSPP's own, so it is asked first.
		getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
			@Override
			public void handleOnBackPressed() {
				back();
			}
		});
	}

	@SuppressLint("SetJavaScriptEnabled")
	private void addPage() {
		web = new WebView(this);
		web.setBackgroundColor(Color.TRANSPARENT);
		WebSettings s = web.getSettings();
		s.setJavaScriptEnabled(true);
		s.setDomStorageEnabled(true);
		s.setDatabaseEnabled(true);
		s.setAllowFileAccess(false);
		s.setAllowContentAccess(false);
		s.setSupportMultipleWindows(false);
		web.addJavascriptInterface(new Bridge(), "VuvoRetroEngine");
		web.setWebViewClient(new Page());
		web.setLongClickable(false);
		web.setOnLongClickListener(v -> true);
		web.setHapticFeedbackEnabled(false);
		addContentView(web, new ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
		web.loadUrl(PlayerActivity.PAGE);
        if(foreground)startPads();
	}

	/** Turns as the phone is set to, like the other systems: PPSSPP would follow the sensor always. */
	@Override
	public void setRequestedOrientation(int orientation) {
		super.setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
	}

	private void back() {
		if (web == null) {
			leave();
			return;
		}
		web.evaluateJavascript("window.VuvoRetroPlay && window.VuvoRetroPlay.back()", v -> {
			if (!"true".equals(v)) leave();
		});
	}

	/** Ends PPSSPP together with the screen, as its own exit does. */
	private void leave() {
		if (isFinishing()) return;
		interruptPlayback();
		processCommand("finish", "");
		overridePendingTransition(android.R.anim.fade_in, android.R.anim.fade_out);
	}

	@Override
	public boolean dispatchTouchEvent(MotionEvent event) {
		return touch.dispatch(event);
	}

	// PPSSPP reapplies its own immersive preference on rotation, resume and emulation messages.
	@Override
	protected void updateSystemUiVisibility() {
		PlayerBars.apply(this);
	}

	@Override
	public void onWindowFocusChanged(boolean focused) {
		super.onWindowFocusChanged(focused);
		if (focused) PlayerBars.apply(this);
		if (!focused) touch.flush();
	}

	@Override
	protected void onResume() {
		super.onResume();
        startPads();
		foreground = true;
	}

	@Override
	protected void onPause() {
        if(hardware!=null)hardware.stop();
		foreground = false;
		interruptPlayback();
		touch.flush();
		// Before PPSSPP's part, which may end the render thread that writes the save.
		if (!PspCore.leaving(SAVE_WAIT_MS)) Log.i(TAG, "PSP: no continue save on leaving");
		super.onPause();
	}

	@Override
	protected void onDestroy() {
		if (interruptions != null) interruptions.close();
		PlayerActivity.open--;
		if (web != null) {
			web.destroy();
			if(hardware!=null){hardware.stop();hardware=null;}
        web = null;
		}
		super.onDestroy();
		if (PlayerActivity.open == 0) PspCore.end();
	}

	private final class Page extends WebViewClient {
        @Override public void onPageFinished(WebView view,String url){if(hardware!=null)hardware.refresh();}
		@Override
		public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest r) {
			String url = r.getUrl().toString();
			WebResourceResponse denied = PlayerActivity.response("text/plain", 403, new ByteArrayInputStream(new byte[0]));
			if (!"GET".equals(r.getMethod()) || !url.startsWith(PlayerActivity.ROOT)) return denied;
			String path = url.substring(PlayerActivity.ROOT.length());
			try {
				if (path.equals("vr/request.json")) {
					return PlayerActivity.response("application/json", 200, new ByteArrayInputStream(request.getBytes(StandardCharsets.UTF_8)));
				}
				if (!packaged.contains(path)) return denied;
				return PlayerActivity.response(PlayerActivity.mimeOf(path), 200, getAssets().open(path));
			} catch (IOException e) {
				Log.w(TAG, "serve " + path + ": " + e);
				return denied;
			}
		}

		@Override
		public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest r) {
			return true;
		}

		@Override
		public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
			// Without the page there are no buttons: keep the progress and go back to the list.
			Log.w(TAG, "PSP play page gone, crashed: " + detail.didCrash());
			if (web != null) {
				((ViewGroup) web.getParent()).removeView(web);
				web.destroy();
				if(hardware!=null){hardware.stop();hardware=null;}
        web = null;
			}
			leave();
			return true;
		}
	}

	/** Calls from the page (web/psp-native.js). */
	private final class Bridge {
		@JavascriptInterface
		public boolean psp() {
			return true;
		}

		@JavascriptInterface
		public boolean coreNative(String kind) {
			return false;
		}

		@JavascriptInterface
		public boolean audioNative() {
			return false;
		}

		@JavascriptInterface
		public void haptic(int level) {
			PlayerActivity.buzz(buzzer, level);
		}

		@JavascriptInterface
		public String pspState() {
			return PspCore.state();
		}

		/** When each slot was saved: {"auto":1790000000000,"1":...}, only the filled ones. */
		@JavascriptInterface
		public String pspSlots() {
			JSONObject out = new JSONObject();
			try {
				String prefix = new JSONObject(PspCore.state()).getString("prefix");
				File dir = new File(SaveBackup.pspFolder(PspActivity.this), "PPSSPP_STATE");
				for (int i = 0; i < SLOTS.length && !prefix.isEmpty(); i++) {
					long when = new File(dir, prefix + "_" + SLOT_FILES[i] + ".ppst").lastModified();
					if (when > 0) out.put(SLOTS[i], when);
				}
			} catch (JSONException | IOException e) {
				Log.w(TAG, "PSP slots: " + e);
			}
			return out.toString();
		}

		@JavascriptInterface
		public void pspAudio(boolean start) {
			if (current.get() != PspActivity.this || interruptions == null) return;
			if (start && foreground && interruptions.take()) PspCore.audio(true);
			else { PspCore.audio(false); interruptions.drop(); }
		}

		@JavascriptInterface
		public int pspAsk(String what, String value) {
			if ("pause".equals(what) || "reset".equals(what)) pspAudio(false);
			return PspCore.ask(what, value);
		}

		@JavascriptInterface
		public int pspSlot(String what, String slot) {
			for (int i = 0; i < SLOTS.length; i++) {
				if (SLOTS[i].equals(slot)) return PspCore.ask(what, String.valueOf(SLOT_FILES[i]));
			}
			return -1;
		}

		@JavascriptInterface
		public String pspAnswer(int id) {
			return PspCore.answer(id);
		}

		@JavascriptInterface
		public void pspKeepAuto(boolean keep) {
			PspCore.keepAuto(keep);
		}

		@JavascriptInterface
		public void pspInput(int mask, float x, float y) {
			PspCore.input(mask, x, y);
		}

		@JavascriptInterface
		public void pspPlace(float x, float y, float scale) {
			PspCore.place(x, y, scale);
		}

		@JavascriptInterface
		public void close() {
			runOnUiThread(PspActivity.this::leave);
		}
	}
}
