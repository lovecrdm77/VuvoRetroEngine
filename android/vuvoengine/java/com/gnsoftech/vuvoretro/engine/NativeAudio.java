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
 * The page sends [1, hz, generation, int16 stereo...]. Only explicit play starts a generation; it keeps a small backlog of the game's sound and stretches or squeezes by up
 * to 2% to hold it (the screen, not the sound card, paces the game). A backlog that runs dry grows
 * by 10 ms, and shrinks back after quiet stretches.
 */
final class NativeAudio {
	private static final String TAG = "VuvoAudio";
	private static final int CAPACITY = 1 << 16;  // frames of game sound held, about 2 s
	private static final int CHUNK = 192;  // frames written per step (4 ms at 48 kHz)
	private static final double MAX_BACKLOG = 0.24;
	/**
	 * Smallest backlog kept: 60 ms for sound made in the app (NativeCore), 90 ms for sound the page sends
	 * (GBA and the other cores in the page), whose busy moments delay it by up to about 80 ms
	 * (2026-12-18 measurements on the A31).
	 */
	private static final double MIN_APP = 0.06, MIN_PAGE = 0.09;
	// DS packs two screens and a snapshot on the core thread. A31 audio gaps reached
	// 118 ms during play. Prime this stream with enough samples to span a save.
	private static final double MIN_NDS = 0.12;
	private volatile double minBacklog = MIN_APP;

	private final HandlerThread inbox = new HandlerThread("vuvo-audio-in");
	private final Handler handler;
	// The audio thread never takes a producer lock. Publish bytes before
	// advancing written, and do not reuse them until the reader advances read.
	// Replacing the entire queue on stop/rate changes isolates an exiting reader.
	private static final class Queue {
		final byte[] ring = new byte[CAPACITY * 4];
		final int hz;
		volatile long written, read;
		long lastAt;
		final java.util.concurrent.atomic.AtomicLong maxGap = new java.util.concurrent.atomic.AtomicLong();
		final java.util.concurrent.atomic.AtomicInteger gaps = new java.util.concurrent.atomic.AtomicInteger();
		Queue(int hz) { this.hz = hz; }
		float sample(int i) {
			return ((ring[i] & 255) | (ring[i+1] << 8)) * (1f / 32768f);
		}
	}
	private volatile Queue stream;
	private volatile boolean running = true;
	private volatile boolean muted = true;
	/** Told when the page stops the sound (it paused the game): NativeCore stops its clock. */
	private volatile Runnable onStop;

	void onStop(Runnable r) {
		onStop = r;
	}
	private volatile Thread output;
	private volatile boolean background;
	private volatile int ticket;
	private int serial;
	private final boolean silentTest;
	private int next() { if (++serial <= 0) serial = 1; return serial; }
	int ticket() { return ticket; }

	synchronized int begin(boolean mute, boolean quick) {
		if (!running || background) return 0;
		if (ticket != 0) end(ticket);
		muted = mute;
		fast = quick;
		return ticket = next();
	}
	synchronized void mode(int id, boolean mute, boolean quick) {
		if (id == 0 || id != ticket) return;
		fast = quick;
		if (mute && !muted) {
			muted = true;
			drain();
		} else muted = mute;
	}
	private void drain() {
		Thread last = output;
		output = null;
		stream = null;
		// The reader takes no producer lock. A dead device cannot block saving.
		if (last != null) try { last.join(140); }
		catch (InterruptedException e) { Thread.currentThread().interrupt(); }
	}
	synchronized void end(int id) {
		if (id == 0 || id != ticket) return;
		ticket = 0;
		next();
		muted = true;
		drain();
		Runnable paused = onStop;
		if (paused != null) paused.run();
	}
	synchronized void background(boolean hidden) {
		background = hidden;
		if (hidden) end(ticket);
	}

	static boolean supported() {
		return WebViewFeature.isFeatureSupported(WebViewFeature.CREATE_WEB_MESSAGE_CHANNEL)
				&& WebViewFeature.isFeatureSupported(WebViewFeature.POST_WEB_MESSAGE)
				&& WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_PORT_SET_MESSAGE_CALLBACK)
				&& WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_ARRAY_BUFFER);
	}

	NativeAudio(boolean silentTest) {
		this.silentTest = silentTest;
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
		if (bytes.length < 16 || bytes.length % 4 != 0) return;
		ByteBuffer in = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN);
		if (in.getInt(0) == 1) add(bytes,12,(bytes.length-12)/4,in.getInt(4),in.getInt(8),MIN_PAGE);
	}

	/**
	 * Sound a core in this app made (NativeCore): interleaved little-endian int16 stereo frames at
	 * the given offset. It arrives here as soon as the frame is made, without the round trip through
	 * the page, whose pauses broke SNES sound up (2026-12-18).
	 */
	void feed(byte[] bytes, int offset, int frames, int hz, boolean nds, int id) {
		if (!running || muted || offset < 0 || frames <= 0 || offset + frames * 4 > bytes.length) return;
		add(bytes, offset, frames, hz, id, nds ? MIN_NDS : MIN_APP);
	}

	/** Fast forward: a game at twice its speed makes twice the sound, played twice as fast. */
	private volatile boolean fast;

	boolean fast() { return fast; }

	private synchronized void add(byte[] in, int offset, int frames, int hz, int id, double minimum) {
		if (id == 0 || id != ticket || background || muted || !running) return;
		minBacklog = minimum;
		if (fast) hz *= 2;
		if (hz < 4000 || hz > 192000 || frames <= 0 || frames > CAPACITY) return;
		Queue q = stream;
		if (q == null || q.hz != hz) stream = q = new Queue(hz);
		long cursor = q.written;
		if (cursor - q.read + frames > CAPACITY) return;
		int at = (int)(cursor % CAPACITY), first = Math.min(frames, CAPACITY - at);
		System.arraycopy(in, offset, q.ring, at * 4, first * 4);
		if (first < frames) System.arraycopy(in, offset + first * 4, q.ring, 0, (frames - first) * 4);
		q.written = cursor + frames;
		long arrived = System.nanoTime();
		if (q.lastAt != 0) {
			long gap = arrived - q.lastAt;
			q.maxGap.accumulateAndGet(gap, Math::max);
			if (gap > 60_000_000L) q.gaps.incrementAndGet();
		}
		q.lastAt = arrived;
		// A single preview frame or an immediately cancelled restore must not open the device.
		// This is within the existing 60/90/120 ms prime, never extra buffered audio.
		if (output == null && cursor > 0 && q.written >= hz / 50) {
			output = new Thread(this::play, "vuvo-audio-out");
			output.setPriority(Thread.MAX_PRIORITY);
			output.start();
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
			if (silentTest && track.setVolume(0f) != AudioTrack.SUCCESS) { track.release(); return; }
			if (output != Thread.currentThread()) { track.release(); return; }
			track.play();
			if (silentTest) Log.i(TAG,"qa gain=0 open=1");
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
		boolean wasFast = false;
		long checked = System.nanoTime();
		long reported = System.nanoTime(), baseline = 0;
		Queue active = null;
		long written = 0;
		AudioTail tail = new AudioTail(outRate, silentTest);
		while (running && output == Thread.currentThread()) {
			int filled = 0;
			Queue q = stream;
			if (q == null || output != Thread.currentThread()) break;
			if (active != q) {
				if (active != null) written += fade(track,tail);
				active = q;
				primed = false;
				baseline = 0;
				checked = System.nanoTime();
				speed = 1;
			}
			int inRate = q.hz, head = (int)(q.read % CAPACITY), count = (int)(q.written - q.read);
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
					chunk[filled * 2] = q.sample(a * 4) * (1 - f) + q.sample(b * 4) * f;
					chunk[filled * 2 + 1] = q.sample(a * 4 + 2) * (1 - f) + q.sample(b * 4 + 2) * f;
					phase += step;
				}
				int used = Math.min(count, (int) phase);
				q.read += used;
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
			// Never loop the final block. Continue a partial fade across chunks.
			tail.finish(chunk,filled);
			int n = track.write(chunk, 0, chunk.length, AudioTrack.WRITE_BLOCKING);
			if (n < 0) break;
			written += n / 2;
			long now = System.nanoTime();
			if (fast != wasFast) {
				wasFast = fast;
				speed = 1;
				baseline = q.written;
				checked = now;
			}
			if (now - checked > (wasFast ? 300_000_000L : 1_000_000_000L)) {
				long current = q.written, received = current - baseline;
				// Only while the game sends sound (not paused); slower than 85% is a stall, not a speed.
				if (received > 0 && inRate > 0) {
					double measured = received / ((now - checked) / 1e9) / inRate;
					// Within 3% and slowly: a larger or quicker change is heard as the music going flat and
					// sharp (2026-12-18). The player itself now makes up late frames, so the game keeps speed.
					// A phone that cannot do twice the speed goes as fast as it can, and its sound with it.
					if (wasFast) speed += (Math.max(0.4, Math.min(1.03, measured)) - speed) * 0.5;
					else if (measured > 0.85) speed += (Math.max(0.97, Math.min(1.03, measured)) - speed) * 0.1;
				}
				baseline = current;
				checked = now;
			}
			// Numbers only, for checks: breaks in the last 10 s and the backlog now (adb logcat -s VuvoAudio).
			if (System.nanoTime() - reported > 10_000_000_000L) {
				long gapMs = q.maxGap.getAndSet(0)/1_000_000L;
				int gapCount = q.gaps.getAndSet(0);
				Log.i(TAG, "dry=" + dry + " gaps60=" + gapCount + " maxGapMs=" + gapMs + " speedPct=" + Math.round(speed * 1000) / 10.0 + " backlogMs=" + Math.round(backlog * 1000) + " rate=" + inRate + " device=" + track.getBufferSizeInFrames());
				dry = 0;
				reported = System.nanoTime();
			}
		}
		try {
			written += fade(track,tail);
			long until = System.nanoTime() + 80_000_000L;
			while ((track.getPlaybackHeadPosition() & 0xffffffffL) < written && System.nanoTime() < until)
				android.os.SystemClock.sleep(1);
			track.pause();
			track.flush();
			track.stop();
		} catch (IllegalStateException ignored) { /* device disconnected */ }
		finally {
			track.release();
			if (silentTest) Log.i(TAG,tail.summary());
		}
	}

	private static int fade(AudioTrack track, AudioTail tail) {
		float[] samples = tail.fade();
		if (samples.length == 0) return 0;
		return Math.max(0,track.write(samples,0,samples.length,AudioTrack.WRITE_BLOCKING))/2;
	}

	void close() {
		running = false;
		end(ticket);
		onStop = null;
		inbox.quitSafely();
	}
}
