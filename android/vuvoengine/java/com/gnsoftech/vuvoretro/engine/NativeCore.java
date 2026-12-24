// VuvoRetro Engine - a game core running in the app instead of in the page (WebAssembly was too slow).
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
 * The page's worker sends binary requests over a message port (see native-cores.js); they run here
 * on one thread with a large stack, because the cores keep global state and bsnes switches stacks.
 * While the page plays, the core runs on its own clock here at the game's frame rate with the
 * buttons of the page's last frame request, and its sound goes straight to NativeAudio. A frame
 * request answers with the newest frame the page has not seen (waiting for the next one if needed),
 * so a busy page drops a picture now and then but the game and its sound never stall (2026-12-18:
 * SNES sound broke up whenever the page paused). Running stops when the page pauses the sound or
 * stops asking for frames.
 */
final class NativeCore {
	private static final String TAG = "VuvoRetroCore";
	private static final int OPEN = 1, FRAME = 2, SAVE = 3;

	/** A core library: one request in, one reply out, always on the same thread. */
	interface Door {
		byte[] call(byte[] request);
		void unload();
		/** Sound frames a second, when the reply to OPEN does not say. */
		int hz();
		default void sent(byte[] message) {}
		default boolean isNds() { return false; }
	}

	/** The WebView can pass binary messages to the app. */
	static boolean supported() {
		return WebViewFeature.isFeatureSupported(WebViewFeature.CREATE_WEB_MESSAGE_CHANNEL)
				&& WebViewFeature.isFeatureSupported(WebViewFeature.POST_WEB_MESSAGE)
				&& WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_PORT_SET_MESSAGE_CALLBACK)
				&& WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_PORT_POST_MESSAGE)
				&& WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_ARRAY_BUFFER);
	}

	/**
	 * A core library holds one game for the whole app. When one play screen replaces another, the old
	 * one is destroyed after the new one has opened its game: only the holder may call or unload.
	 */
	private static final Object GATE = new Object();
	private static NativeCore holder;

	private final Door door;
	/** False for the start-screen check: each request runs one frame at once, without clock or sound. */
	private final boolean playing;
	private int hz;
	private final Handler handler;
	private final Looper looper;
	/** Port of the game opened last; older ports (a replaced game) get errors. Core thread only. */
	private WebMessagePortCompat owner;
	/** Core-thread state of the running game: buttons, newest frame, the page's waiting request. */
	private byte[] input, latest;
	private boolean latestSent, active, preview;
	private WebMessagePortCompat waiting;
	private long nextAt, lastAsk;
	private final Runnable stepper = this::step;
	private static final long IDLE_NS = 300_000_000L;  // page stopped asking: it paused
	/** Where the sound goes straight away (null: the page sends it on). */
	private volatile NativeAudio sound;

	void sound(NativeAudio audio) {
		sound = audio;
	}

	private byte[] call(byte[] q) {
		synchronized (GATE) {
			if (q[0] == OPEN && holder != this) {
				// A check never takes the core from a game being played; one that is closing gets a moment.
				for (long end = System.nanoTime() + 3_000_000_000L; !playing && holder != null && holder.playing; ) {
					long left = (end - System.nanoTime()) / 1_000_000L;
					if (left <= 0) return new byte[]{1, 0, 0, 0};
					try {
						GATE.wait(left);
					} catch (InterruptedException e) {
						return new byte[]{1, 0, 0, 0};
					}
				}
				if (holder != null) holder.door.unload();
				holder = this;
			}
			return holder == this ? door.call(q) : new byte[]{1, 0, 0, 0};
		}
	}

	private void unload() {
		synchronized (GATE) {
			if (holder != this) return;
			door.unload();
			holder = null;
			GATE.notifyAll();
		}
	}

	/** A play screen holds a core: a check that failed meanwhile says nothing about its game. */
	static boolean busy() {
		synchronized (GATE) {
			return holder != null && holder.playing;
		}
	}

	// Little-endian unsigned fields of the native frame header.
	private static long field(byte[] b, int i) {
		return (b[i] & 255L) | (b[i+1] & 255L) << 8 | (b[i+2] & 255L) << 16 | (b[i+3] & 255L) << 24;
	}

	private byte[] frame(byte[] q) {
		long started = System.nanoTime();
		if (lastFrame != 0) maxIdle = Math.max(maxIdle, started - lastFrame);
		NativeAudio out = sound;
		int generation = out != null ? out.ticket() : 0;
		byte[] r = call(q);
		long took = System.nanoTime() - started;
		if (took > 20_000_000L) {
			slow++;
			if (took > slowMax) slowMax = took;
		}
		if (out != null && r.length >= 28 && r[0] == 0) {
			long w = field(r,4), h = field(r,8), pairs = field(r,12);
			long at = 28 + w * h * 4;
			if (pairs > 0 && at + pairs * 4 == r.length) {
				long entered = System.nanoTime();
				out.feed(r, (int) at, (int) pairs, hz, door.isNds(), generation);
				maxAdd = Math.max(maxAdd, System.nanoTime() - entered);
				r[1] = 1;
			} else empty++;
		}
		lastFrame = System.nanoTime();
		maxFeed = Math.max(maxFeed, lastFrame - started - took);
		return r;
	}

	NativeCore(Door door, boolean playing) {
		this.door = door;
		this.playing = playing;
		hz = door.hz();
		CountDownLatch ready = new CountDownLatch(1);
		Looper[] box = new Looper[1];
		Thread t = new Thread(null, () -> {
			// Checks and first pictures run beside the list someone is using: they get what is left over.
			if (!playing) android.os.Process.setThreadPriority(android.os.Process.THREAD_PRIORITY_BACKGROUND);
			else try {
				Log.i(TAG, "fast cores " + NativeSnes.fastCores());
			} catch (Throwable e) {
				Log.w(TAG, "fast cores: " + e);
			}
			Looper.prepare();
			box[0] = Looper.myLooper();
			ready.countDown();
			Looper.loop();
		}, "vuvo-core", 16 << 20);
		if (playing) t.setPriority(Thread.MAX_PRIORITY);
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

	/** Slow frames and frames the page never saw in the last 10 s, numbers only (adb logcat -s VuvoRetroCore). */
	private long lastFrame, maxIdle, maxFeed, maxAdd;
	private int empty;
	private long windowAt = System.nanoTime(), slowMax;
	private int slow, made, skipped;

	/** Runs the frames that are due, hands the newest to a waiting request, and sets the next run. */
	private void step() {
		if (!active || owner == null || input == null) return;
		long now = System.nanoTime();
		if (now - lastAsk > IDLE_NS) {
			Log.i(TAG,"idleMs=" + (now-lastAsk)/1000000);
			stopRunning();
			return;
		}
		long period = 16_639_000L;
		boolean quick = false;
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
			// Fast forward: this clock, not the page, sets the speed of these games. The page shows every other picture.
			NativeAudio out = sound;
			quick = out != null && out.fast();
			if (quick) period /= 2;
			nextAt += period;
			now = System.nanoTime();
		}
		// Far behind (the phone stalled): start the clock again instead of racing to catch up. A phone
		// that cannot make double speed goes as fast as it can, without a rest in between.
		if (now - nextAt > 4 * period) nextAt = quick ? now : now + period;
		deliver();
		if (now - windowAt > 10_000_000_000L) {
			Log.i(TAG, "made=" + made + " unseen=" + skipped + " slow20=" + slow + " maxMs=" + slowMax / 1_000_000L);
			Log.i(TAG, "maxIdleUs=" + maxIdle/1000);
			Log.i(TAG, "maxFeedUs=" + maxFeed/1000 + " empty=" + empty);
			Log.i(TAG, "maxAddUs=" + maxAdd/1000);
			maxIdle = maxFeed = maxAdd = empty = 0;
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
		lastFrame = 0;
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
				preview = playing && door.isNds();
				hz = r.length >= 16 && r[0] == 0 ? java.nio.ByteBuffer.wrap(r).order(java.nio.ByteOrder.LITTLE_ENDIAN).getInt(12) : door.hz();
			} else if (port != owner) {
				r = new byte[]{1, 0, 0, 0};
			} else if (q[0] == FRAME && preview) {
				// The page asks for one picture before committing its save row. It
				// ignores this frame's PCM. Start the DS clock with the next request.
				preview = false;
				r = call(q);
			} else if (q[0] == FRAME && playing) {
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
				else if (active) lastAsk = System.nanoTime();
				long start = System.nanoTime();
				r = call(q);
				if (playing && q[0] == SAVE)
					Log.i(TAG, "saveMode=" + q[1] + " us=" + (System.nanoTime()-start)/1000);
				// 3 save, 4 load, 5 reset: the answer (0 = done) and the size only.
				if (playing) Log.i(TAG, "op " + q[0] + " -> " + r[0] + ", " + Math.max(q.length, r.length));
			}
		} catch (Throwable t) {
			Log.w(TAG, "core call " + q[0] + ": " + t);
			r = new byte[]{1, 0, 0, 0};
		}
		send(port, r);
	}

	private void send(WebMessagePortCompat port, byte[] r) {
		if (playing && r == latest) door.sent(r);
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
