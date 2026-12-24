package com.gnsoftech.vuvoretro.engine;

import android.os.Handler;
import android.os.Looper;
import android.view.MotionEvent;

/**
 * Keeps held game buttons held when the phone takes a thumb for a palm.
 *
 * Samsung phones then turn one event of the running touch into ACTION_CANCEL and go on sending the
 * others. Android's views drop everything after a cancel until every finger is lifted, so the pad
 * was dead for as long as the other thumb held a button. Here a cancel waits for a moment: when
 * the same fingers go on, it never happened; otherwise it is passed on, and fingers that come back
 * later start as a new touch.
 */
final class SteadyTouch {
	interface Next { boolean dispatch(MotionEvent event); }

	private static final long WAIT = 250;
	private final Next next;
	private final Handler handler = new Handler(Looper.getMainLooper());
	private final Runnable late = this::flush;
	private MotionEvent cancel;
	/** The views got a cancel (or never a start) for the fingers that are still down. */
	private boolean broken;

	SteadyTouch(Next next) { this.next = next; }

	boolean dispatch(MotionEvent event) {
		int action = event.getActionMasked();
		if (action == MotionEvent.ACTION_CANCEL) {
			if (broken || cancel != null) return true;
			cancel = MotionEvent.obtain(event);
			handler.postDelayed(late, WAIT);
			return true;
		}
		if (action == MotionEvent.ACTION_DOWN) {
			flush();
			broken = false;
			return next.dispatch(event);
		}
		if (cancel != null) {
			handler.removeCallbacks(late);
			cancel.recycle();
			cancel = null;
		} else if (broken) {
			if (action == MotionEvent.ACTION_UP) return true;
			restart(event);
			broken = false;
		}
		return next.dispatch(event);
	}

	/** The touch really ended: the screen is left, loses its focus, or no finger went on. */
	void flush() {
		if (cancel == null) return;
		handler.removeCallbacks(late);
		MotionEvent event = cancel;
		cancel = null;
		broken = true;
		next.dispatch(event);
		event.recycle();
	}

	/** Puts the fingers that were already down before this event down again, one by one. */
	private void restart(MotionEvent event) {
		int all = event.getPointerCount(), fresh = event.getActionMasked() == MotionEvent.ACTION_POINTER_DOWN ? event.getActionIndex() : -1;
		MotionEvent.PointerProperties[] who = new MotionEvent.PointerProperties[all];
		MotionEvent.PointerCoords[] where = new MotionEvent.PointerCoords[all];
		int n = 0;
		for (int i = 0; i < all; i++) {
			if (i == fresh) continue;
			event.getPointerProperties(i, who[n] = new MotionEvent.PointerProperties());
			event.getPointerCoords(i, where[n] = new MotionEvent.PointerCoords());
			int action = n == 0 ? MotionEvent.ACTION_DOWN : MotionEvent.ACTION_POINTER_DOWN | n << MotionEvent.ACTION_POINTER_INDEX_SHIFT;
			n++;
			MotionEvent down = MotionEvent.obtain(event.getDownTime(), event.getEventTime(), action, n, who, where, event.getMetaState(),
					event.getButtonState(), event.getXPrecision(), event.getYPrecision(), event.getDeviceId(), event.getEdgeFlags(), event.getSource(), 0);
			next.dispatch(down);
			down.recycle();
		}
	}
}
