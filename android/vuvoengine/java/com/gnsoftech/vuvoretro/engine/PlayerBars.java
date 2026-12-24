// Game controls and the PSP surface share one inset, including on Android 15.
package com.gnsoftech.vuvoretro.engine;

import android.app.Activity;
import android.content.res.Configuration;
import android.graphics.Color;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;

import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;

final class PlayerBars {
	private PlayerBars() {}

	private static boolean portrait(Activity owner) {
		return owner.getResources().getConfiguration().orientation != Configuration.ORIENTATION_LANDSCAPE;
	}

	interface KeyboardInset { void set(int bottomDp); }

	static void install(Activity owner) { install(owner,null); }
	static void install(Activity owner, KeyboardInset keyboard) {
		Window window = owner.getWindow();
		WindowCompat.setDecorFitsSystemWindows(window, false);
		View content = owner.findViewById(android.R.id.content);
		content.setBackgroundColor(Color.rgb(5, 7, 12));
		ViewCompat.setOnApplyWindowInsetsListener(content, (root, insets) -> {
			int types = WindowInsetsCompat.Type.displayCutout() | WindowInsetsCompat.Type.captionBar();
			if (portrait(owner)) types |= WindowInsetsCompat.Type.statusBars();
			// Transient bar animations must not move the buttons under a finger.
			Insets safe = insets.getInsetsIgnoringVisibility(types);
			root.setPadding(safe.left, safe.top, safe.right, safe.bottom);
			if (keyboard != null) {
				Insets nav = insets.getInsetsIgnoringVisibility(WindowInsetsCompat.Type.navigationBars()
						| WindowInsetsCompat.Type.mandatorySystemGestures());
				int extra = Math.max(0,nav.bottom - safe.bottom);
				keyboard.set((int)Math.ceil(extra / root.getResources().getDisplayMetrics().density));
			}
			return WindowInsetsCompat.CONSUMED;
		});
		apply(owner);
	}

	static void apply(Activity owner) {
		Window window = owner.getWindow();
		boolean clock = portrait(owner);
		if (clock) window.clearFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN);
		WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(window, window.getDecorView());
		controller.setAppearanceLightStatusBars(false);
		controller.setAppearanceLightNavigationBars(false);
		controller.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
		controller.hide(WindowInsetsCompat.Type.navigationBars());
		if (clock) controller.show(WindowInsetsCompat.Type.statusBars());
		else controller.hide(WindowInsetsCompat.Type.statusBars());
		ViewCompat.requestApplyInsets(window.getDecorView());
	}
}
