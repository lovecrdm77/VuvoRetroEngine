package com.gnsoftech.vuvoretro.engine;

import android.media.AudioAttributes;
import android.media.AudioFormat;
import android.media.AudioManager;
import android.media.AudioTrack;
import android.os.Handler;
import android.os.HandlerThread;
import android.util.Log;

import androidx.webkit.WebMessageCompat;
import androidx.webkit.WebMessagePortCompat;
import androidx.webkit.WebViewFeature;

import java.nio.ByteBuffer;
import java.nio.ByteOrder;

/**
 * Game sound played by Android instead of the WebView (2026-12-18: sound in every player broke up
 * and crackled on the A31). The WebView offers either a 3 ms device buffer, too short for a busy
 * phone, or 170 ms, too late; an AudioTrack takes a buffer in between.
 *
 * The page posts ArrayBuffers on its port: [int op][int hz][int16 stereo frames...] with op 1 =
 * sound, op 2 = stop (drop what is queued). One thread resamples to the phone's own rate and
 * writes to the track; it keeps a small backlog of the game's sound and stretches or squeezes by up
 * to 2% to hold it (the screen, not the sound card, paces the game). A backlog that runs dry grows
 * by 10 ms, and shrinks back after quiet stretches.
 */
final class NativeAudio {
	private static final String TAG = "VuvoAudio";
	private static final int CAPACITY = 1 << 16;  // frames of game sound held, about 2 s
	private static final int CHUNK = 192;  // frames written per step (4 ms at 48 kHz)
	private static final double MAX_BACKLOG = 0.24;
	/**
	 * Smallest backlog kept: 60 ms for sound made in the app (SNES), 90 ms for sound the page sends
	 * (GBA and the other cores in the page), whose busy moments delay it by up to about 80 ms
	 * (2026-12-18 measurements on the A31).
	 */
	private static final double MIN_APP = 0.06, MIN_PAGE = 0.09;
	private volatile double minBacklog = MIN_APP;

	private final HandlerThread inbox = new HandlerThread("vuvo-audio-in");
	private final Handler handler;
	private final Object lock = new Object();
	private final float[] ring = new float[CAPACITY * 2];
	private int head, count, inRate;
	/** Game sound frames received since the last speed check (how fast the game really runs). */
	private long received;
	/** Pauses in the sound coming from the page, for the 10 s numbers in the log. */
	private long lastAt, maxGap;
	private int gaps;
	private volatile boolean running = true;
	/** Set by the page (op 3); silent until the page says otherwise, so a muted game stays quiet. */
	private volatile boolean muted = true;
	/** Told when the page stops the sound (it paused the game): NativeSnes stops its clock. */
	private volatile Runnable onStop;

	void onStop(Runnable r) {
		onStop = r;
	}
	private Thread output;

	static boolean supported() {
		return WebViewFeature.isFeatureSupported(WebViewFeature.CREATE_WEB_MESSAGE_CHANNEL)
				&& WebViewFeature.isFeatureSupported(WebViewFeature.POST_WEB_MESSAGE)
				&& WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_PORT_SET_MESSAGE_CALLBACK)
				&& WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_ARRAY_BUFFER);
	}

	NativeAudio() {
		inbox.start();
		handler = new Handler(inbox.getLooper());
	}

	void adopt(WebMessagePortCompat port) {
		// The callback receives a fresh wrapper each time; the adopted port is the one that counts.
		port.setWebMessageCallback(handler, new WebMessagePortCompat.WebMessageCallbackCompat() {
			@Override public void onMessage(WebMessagePortCompat ignored, WebMessageCompat message) { receive(message); }
		});
	}

	private void receive(WebMessageCompat message) {
		if (!running || message.getType() != WebMessageCompat.TYPE_ARRAY_BUFFER) return;
		byte[] bytes = message.getArrayBuffer();
		if (bytes.length < 8 || (bytes.length - 8) % 4 != 0) return;
		ByteBuffer in = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN);
		int op = in.getInt(0), hz = in.getInt(4);
		if (op == 2) {
			synchronized (lock) { count = 0; }
			Runnable paused = onStop;
			if (paused != null) paused.run();
			return;
		}
		if (op == 3) {
			muted = hz != 0;
			if (muted) synchronized (lock) { count = 0; }
			return;
		}
		if (op != 1) return;
		minBacklog = MIN_PAGE;
		add(in, 8, (bytes.length - 8) / 4, hz);
	}

	/**
	 * Sound a core in this app made (NativeSnes): interleaved little-endian int16 stereo frames at
	 * the given offset. It arrives here as soon as the frame is made, without the round trip through
	 * the page, whose pauses broke SNES sound up (2026-12-18).
	 */
	void feed(byte[] bytes, int offset, int frames, int hz) {
		if (!running || muted || offset < 0 || frames <= 0 || offset + frames * 4 > bytes.length) return;
		minBacklog = MIN_APP;
		add(ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN), offset, frames, hz);
	}

	private void add(ByteBuffer in, int offset, int frames, int hz) {
		if (hz < 4000 || hz > 192000) return;
		synchronized (lock) {
			if (hz != inRate) { inRate = hz; count = 0; head = 0; received = 0; }
			if (count + frames > CAPACITY) return;  // far ahead for a moment: drop this chunk
			int at = (head + count) % CAPACITY;
			for (int i = 0; i < frames; i++) {
				ring[at * 2] = in.getShort(offset + i * 4) / 32768f;
				ring[at * 2 + 1] = in.getShort(offset + 2 + i * 4) / 32768f;
				at = (at + 1) % CAPACITY;
			}
			count += frames;
			received += frames;
			long arrived = System.nanoTime();
			if (lastAt != 0) {
				long gap = arrived - lastAt;
				if (gap > maxGap) maxGap = gap;
				if (gap > 60_000_000L) gaps++;
			}
			lastAt = arrived;
		}
		synchronized (this) {
			if (output == null) {
				output = new Thread(this::play, "vuvo-audio-out");
				output.setPriority(Thread.MAX_PRIORITY);
				output.start();
			}
		}
	}

	private void play() {
		android.os.Process.setThreadPriority(android.os.Process.THREAD_PRIORITY_URGENT_AUDIO);
		int outRate = AudioTrack.getNativeOutputSampleRate(AudioManager.STREAM_MUSIC);
		if (outRate <= 0) outRate = 48000;
		int min = AudioTrack.getMinBufferSize(outRate, AudioFormat.CHANNEL_OUT_STEREO, AudioFormat.ENCODING_PCM_FLOAT);
		AudioTrack track;
		try {
			track = new AudioTrack.Builder()
					.setAudioAttributes(new AudioAttributes.Builder()
							.setUsage(AudioAttributes.USAGE_GAME)
							.setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build())
					.setAudioFormat(new AudioFormat.Builder()
							.setEncoding(AudioFormat.ENCODING_PCM_FLOAT)
							.setSampleRate(outRate)
							.setChannelMask(AudioFormat.CHANNEL_OUT_STEREO).build())
					.setTransferMode(AudioTrack.MODE_STREAM)
					.setPerformanceMode(AudioTrack.PERFORMANCE_MODE_LOW_LATENCY)
					.setBufferSizeInBytes(Math.max(min, outRate / 10 * 8))
					.build();
			// About 40 ms in the device: long enough for a busy phone, short enough to feel direct.
			track.setBufferSizeInFrames(Math.max(CHUNK * 2, outRate / 25));
			track.play();
		} catch (RuntimeException failed) {
			Log.w(TAG, "no audio track", failed);
			return;
		}
		float[] chunk = new float[CHUNK * 2];
		double phase = 0, drift = 0, backlog = minBacklog;
		long quietSince = System.nanoTime();
		boolean primed = false;
		int dry = 0;
		// The game's real speed against its nominal sound rate: a phone that runs it 5% slow also makes
		// 5% less sound, which no backlog can cover, so playback follows (a slightly lower pitch).
		double speed = 1;
		long checked = System.nanoTime();
		long reported = System.nanoTime();
		while (running) {
			int filled = 0;
			synchronized (lock) {
				if (inRate > 0) {
					if (backlog < minBacklog) backlog = minBacklog;
					double target = inRate * backlog;
					if (!primed && count >= target) { primed = true; phase = 0; drift = 0; }
					if (primed) {
						double error = Math.max(-1, Math.min(1, (count - target) / target));
						drift += (error - drift) * 0.02;
						double step = inRate * speed / outRate * (1 + 0.02 * drift);
						for (; filled < CHUNK; filled++) {
							int k = (int) phase;
							if (k + 1 >= count) break;
							float f = (float) (phase - k);
							int a = (head + k) % CAPACITY, b = (a + 1) % CAPACITY;
							chunk[filled * 2] = ring[a * 2] * (1 - f) + ring[b * 2] * f;
							chunk[filled * 2 + 1] = ring[a * 2 + 1] * (1 - f) + ring[b * 2 + 1] * f;
							phase += step;
						}
						int used = (int) phase;
						head = (head + used) % CAPACITY;
						count -= used;
						phase -= used;
						if (filled < CHUNK) {
							// Ran dry: wait for a longer backlog before playing again.
							primed = false;
							backlog = Math.min(MAX_BACKLOG, backlog + 0.02);
							dry++;
							quietSince = System.nanoTime();
						} else if (backlog > minBacklog && System.nanoTime() - quietSince > 10_000_000_000L) {
							backlog = Math.max(minBacklog, backlog - 0.005);
							quietSince = System.nanoTime();
						}
					}
				}
			}
			// A short fade into silence instead of a click when the sound runs out.
			float lastL = filled > 0 ? chunk[filled * 2 - 2] : 0, lastR = filled > 0 ? chunk[filled * 2 - 1] : 0;
			for (int i = filled; i < CHUNK; i++) {
				float g = Math.max(0, 1 - (i - filled) / 32f);
				chunk[i * 2] = lastL * g;
				chunk[i * 2 + 1] = lastR * g;
			}
			if (track.write(chunk, 0, chunk.length, AudioTrack.WRITE_BLOCKING) < 0) break;
			long now = System.nanoTime();
			if (now - checked > 1_000_000_000L) {
				synchronized (lock) {
					// Only while the game sends sound (not paused); slower than 85% is a stall, not a speed.
					if (received > 0 && inRate > 0) {
						double measured = received / ((now - checked) / 1e9) / inRate;
						// Within 3% and slowly: a larger or quicker change is heard as the music going flat and
						// sharp (2026-12-18). The player itself now makes up late frames, so the game keeps speed.
						if (measured > 0.85) speed += (Math.max(0.97, Math.min(1.03, measured)) - speed) * 0.1;
					}
					received = 0;
				}
				checked = now;
			}
			// Numbers only, for checks: breaks in the last 10 s and the backlog now (adb logcat -s VuvoAudio).
			if (System.nanoTime() - reported > 10_000_000_000L) {
				long gapMs;
				int gapCount;
				synchronized (lock) {
					gapMs = maxGap / 1_000_000L;
					gapCount = gaps;
					maxGap = 0;
					gaps = 0;
				}
				Log.i(TAG, "dry=" + dry + " gaps60=" + gapCount + " maxGapMs=" + gapMs + " speedPct=" + Math.round(speed * 1000) / 10.0 + " backlogMs=" + Math.round(backlog * 1000) + " rate=" + inRate + " device=" + track.getBufferSizeInFrames());
				dry = 0;
				reported = System.nanoTime();
			}
		}
		try { track.stop(); } catch (IllegalStateException ignored) { /* already stopped */ }
		track.release();
	}

	void close() {
		running = false;
		inbox.quitSafely();
	}
}
