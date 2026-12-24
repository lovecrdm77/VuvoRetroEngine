package com.gnsoftech.vuvoretro.engine;

import android.app.Activity;
import android.content.*;
import android.media.*;
import android.os.Build;

// Loss pauses once. A route or focus returning never presses Continue.
final class AudioInterrupt extends BroadcastReceiver {
	private final Activity context;
	private final AudioManager manager;
	private final AudioFocusRequest focus;
	private final Runnable pause;
	private volatile boolean held;
	private boolean closed;
	AudioInterrupt(Activity app, Runnable stop, boolean manageFocus) {
		context = app;
		pause = stop;
		manager = app.getSystemService(AudioManager.class);
		focus = !manageFocus ? null : new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
			.setAudioAttributes(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_GAME).build())
			.setOnAudioFocusChangeListener(change -> { if (change < 0 && held) pause.run(); })
			.build();
		IntentFilter filter = new IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY);
		filter.addAction(Intent.ACTION_SCREEN_OFF);
		if (Build.VERSION.SDK_INT >= 33) app.registerReceiver(this,filter,Context.RECEIVER_NOT_EXPORTED);
		else app.registerReceiver(this,filter);
	}
	@Override public void onReceive(Context c, Intent i) { pause.run(); }
	synchronized boolean take() {
		if (closed) return false;
		if (held || focus == null) return true;
		return held = manager.requestAudioFocus(focus) == AudioManager.AUDIOFOCUS_REQUEST_GRANTED;
	}
	synchronized void drop() {
		if (held) {
			held = false;
			manager.abandonAudioFocusRequest(focus);
		}
	}
	synchronized void close() { if (closed) return; closed = true; drop(); context.unregisterReceiver(this); }
}
