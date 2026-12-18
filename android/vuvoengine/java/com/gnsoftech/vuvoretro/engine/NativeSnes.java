// VuvoRetro Engine - bsnes running in the app instead of in the page (WebAssembly was too slow).
// Copyright (C) 2026 GNSOFTECH. GNU General Public License 3.0 or later.
package com.gnsoftech.vuvoretro.engine;

import android.os.Handler;
import android.os.Looper;
import android.util.Log;

import androidx.webkit.WebMessageCompat;
import androidx.webkit.WebMessagePortCompat;
import androidx.webkit.WebViewFeature;

import java.util.concurrent.CountDownLatch;

/**
 * The page's SNES worker sends binary requests over a message port (see snes-native.js); they run
 * here on one thread with a large stack, because bsnes keeps global state and switches stacks.
 * While the page plays, the core runs on its own clock here at the game's frame rate with the
 * buttons of the page's last frame request, and its sound goes straight to NativeAudio. A frame
 * request answers with the newest frame the page has not seen (waiting for the next one if needed),
 * so a busy page drops a picture now and then but the game and its sound never stall (2026-12-18:
 * SNES sound broke up whenever the page paused). Running stops when the page pauses the sound or
 * stops asking for frames.
 */
final class NativeSnes {
	private static final String TAG = "VuvoRetroSnes";
	private static final int OPEN = 1, FRAME = 2, SAVE = 3;
	/** bsnes sound rate (vuvo.cpp sets Audio/Frequency 48000; the page's spec says the same). */
	private static final int SNES_HZ = 48000;
	private static final boolean LOADED;

	static {
		boolean ok = false;
		try {
			System.loadLibrary("vuvosnes");
			ok = true;
		} catch (Throwable t) {
			Log.w(TAG, "no native SNES core: " + t);
		}
		LOADED = ok;
	}

	private static native byte[] call(byte[] request);
	private static native void unload();
	/** Keeps the calling thread on the fastest cores; returns how many (0 = unchanged). */
	private static native int fastCores();

	static boolean supported() {
		return LOADED
				&& WebViewFeature.isFeatureSupported(WebViewFeature.CREATE_WEB_MESSAGE_CHANNEL)
				&& WebViewFeature.isFeatureSupported(WebViewFeature.POST_WEB_MESSAGE)
				&& WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_PORT_SET_MESSAGE_CALLBACK)
				&& WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_PORT_POST_MESSAGE)
				&& WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_ARRAY_BUFFER);
	}

	private final Handler handler;
	private final Looper looper;
	/** Port of the game opened last; older ports (a replaced game) get errors. Core thread only. */
	private WebMessagePortCompat owner;
	/** Core-thread state of the running game: buttons, newest frame, the page's waiting request. */
	private byte[] input, latest;
	private boolean latestSent, active;
	private WebMessagePortCompat waiting;
	private long nextAt, lastAsk;
	private final Runnable stepper = this::step;
	private static final long IDLE_NS = 300_000_000L;  // page stopped asking: it paused
	/** Where SNES sound goes straight away (null: the page sends it on). */
	private volatile NativeAudio sound;

	void sound(NativeAudio audio) {
		sound = audio;
	}

	/** One frame from the core; its sound goes to the app's audio at once, marked by reply byte 1. */
	private byte[] frame(byte[] q) {
		long started = System.nanoTime();
		byte[] r = call(q);
		long took = System.nanoTime() - started;
		if (took > 20_000_000L) {
			slow++;
			if (took > slowMax) slowMax = took;
		}
		NativeAudio out = sound;
		if (out != null && r.length >= 28 && r[0] == 0) {
			java.nio.ByteBuffer b = java.nio.ByteBuffer.wrap(r).order(java.nio.ByteOrder.LITTLE_ENDIAN);
			long w = b.getInt(4) & 0xffffffffL, h = b.getInt(8) & 0xffffffffL, pairs = b.getInt(12) & 0xffffffffL;
			long at = 28 + w * h * 4;
			if (pairs > 0 && at + pairs * 4 == r.length) {
				out.feed(r, (int) at, (int) pairs, SNES_HZ);
				r[1] = 1;
			}
		}
		return r;
	}

	NativeSnes() {
		CountDownLatch ready = new CountDownLatch(1);
		Looper[] box = new Looper[1];
		Thread t = new Thread(null, () -> {
			if (LOADED) {
				try {
					Log.i(TAG, "fast cores " + fastCores());
				} catch (Throwable e) {
					Log.w(TAG, "fast cores: " + e);
				}
			}
			Looper.prepare();
			box[0] = Looper.myLooper();
			ready.countDown();
			Looper.loop();
		}, "vuvo-snes", 16 << 20);
		t.setPriority(Thread.MAX_PRIORITY);
		t.start();
		try {
			ready.await();
		} catch (InterruptedException e) {
			Thread.currentThread().interrupt();
		}
		looper = box[0];
		handler = new Handler(looper);
	}

	/** Serves requests arriving on this page port. */
	void adopt(WebMessagePortCompat port) {
		// The callback's own port argument is a fresh wrapper on every message: keep ours for identity.
		port.setWebMessageCallback(handler, new WebMessagePortCompat.WebMessageCallbackCompat() {
			@Override
			public void onMessage(WebMessagePortCompat ignored, WebMessageCompat message) {
				serve(port, message);
			}
		});
	}

	/** Slow frames and frames the page never saw in the last 10 s, numbers only (adb logcat -s VuvoRetroSnes). */
	private long windowAt = System.nanoTime(), slowMax;
	private int slow, made, skipped;

	/** Runs the frames that are due, hands the newest to a waiting request, and sets the next run. */
	private void step() {
		if (!active || owner == null || input == null) return;
		long now = System.nanoTime();
		if (now - lastAsk > IDLE_NS) {
			stopRunning();
			return;
		}
		long period = 16_639_000L;
		for (int runs = 0; now >= nextAt && runs < 4; runs++) {
			byte[] r;
			try {
				r = frame(input);
			} catch (Throwable t) {
				Log.w(TAG, "core frame: " + t);
				r = new byte[]{1, 0, 0, 0};
			}
			if (latest != null && !latestSent) skipped++;
			latest = r;
			latestSent = false;
			made++;
			if (r[0] != 0) {
				// The core failed: tell the page and stop until it asks again.
				deliver();
				active = false;
				return;
			}
			double fps = java.nio.ByteBuffer.wrap(r).order(java.nio.ByteOrder.LITTLE_ENDIAN).getDouble(20);
			if (fps > 20 && fps < 100) period = (long) (1e9 / fps);
			nextAt += period;
			now = System.nanoTime();
		}
		// Far behind (the phone stalled): start the clock again instead of racing to catch up.
		if (now - nextAt > 4 * period) nextAt = now + period;
		deliver();
		if (now - windowAt > 10_000_000_000L) {
			Log.i(TAG, "made=" + made + " unseen=" + skipped + " slow20=" + slow + " maxMs=" + slowMax / 1_000_000L);
			made = skipped = slow = 0;
			slowMax = 0;
			windowAt = now;
		}
		long wait = Math.max(0, (nextAt - System.nanoTime() + 999_999L) / 1_000_000L);
		handler.postAtTime(stepper, android.os.SystemClock.uptimeMillis() + wait);
	}

	private void deliver() {
		if (waiting != null && latest != null && !latestSent) {
			send(waiting, latest);
			latestSent = true;
			waiting = null;
		}
	}

	/** Stops running; a request still waiting gets the newest frame so the page never hangs. */
	private void stopRunning() {
		active = false;
		handler.removeCallbacks(stepper);
		if (waiting != null && latest != null) {
			send(waiting, latest);
			latestSent = true;
		}
		waiting = null;
	}

	/** The page paused its sound (pause, background, mute): stop the game until it asks again. */
	void pause() {
		handler.post(this::stopRunning);
	}

	private void serve(WebMessagePortCompat port, WebMessageCompat message) {
		if (message == null || message.getType() != WebMessageCompat.TYPE_ARRAY_BUFFER) return;
		byte[] q = message.getArrayBuffer();
		if (q == null || q.length < 4) return;
		byte[] r;
		try {
			if (q[0] == OPEN) {
				stopRunning();
				latest = null;
				input = null;
				owner = port;
				r = call(q);
			} else if (port != owner) {
				r = new byte[]{1, 0, 0, 0};
			} else if (q[0] == FRAME) {
				input = q;
				lastAsk = System.nanoTime();
				if (latest != null && !latestSent) {
					send(port, latest);
					latestSent = true;
				} else {
					waiting = port;
				}
				if (!active) {
					active = true;
					nextAt = lastAsk;
					handler.removeCallbacks(stepper);
					handler.post(stepper);
				}
				return;
			} else {
				// Loading or resetting changes the game: the next request waits for a fresh frame.
				if (q[0] != SAVE) latestSent = true;
				r = call(q);
			}
		} catch (Throwable t) {
			Log.w(TAG, "core call " + q[0] + ": " + t);
			r = new byte[]{1, 0, 0, 0};
		}
		send(port, r);
	}

	private static void send(WebMessagePortCompat port, byte[] r) {
		try {
			port.postMessage(new WebMessageCompat(r));
		} catch (RuntimeException e) {
			Log.w(TAG, "reply: " + e);
		}
	}

	void close() {
		handler.post(() -> {
			stopRunning();
			latest = null;
			owner = null;
			unload();
			looper.quitSafely();
		});
	}
}
