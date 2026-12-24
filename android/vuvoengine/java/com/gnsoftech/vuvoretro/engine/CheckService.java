// VuvoRetro Engine - start-screen check of folder games, for the VuvoRetro app.
// Copyright (C) 2026 GNSOFTECH. GNU General Public License 3.0 or later.
package com.gnsoftech.vuvoretro.engine;

import android.annotation.SuppressLint;
import android.app.Service;
import android.content.Intent;
import android.content.res.AssetManager;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.Message;
import android.os.Messenger;
import android.os.RemoteException;
import android.util.Log;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import androidx.webkit.WebMessageCompat;
import androidx.webkit.WebMessagePortCompat;
import androidx.webkit.WebViewCompat;

import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * Bound service. The VuvoRetro app sends {@link #MSG_CHECK} with a play intent (data and ClipData =
 * the game's files, read access granted to this package; extras as for PLAY) and a job number.
 * A WebView that is never shown boots the game briefly (player/check.html) and the service answers
 * {@link #MSG_RESULT} with {"ok":..,"reason":..,"frames":..}. No picture or game data is returned or kept.
 */
public class CheckService extends Service {
	static final int MSG_CHECK = 1, MSG_RESULT = 2, MSG_CANCEL = 3;
	private static final String TAG = "VuvoRetroCheck";
	private static final String ROOT = "https://appassets.androidplatform.net/";
	private static final String PAGE = ROOT + "player/check.html";
	private static final int MAX_QUEUE = 64;
	private static final long JOB_LIMIT = 100_000;

	private static final class Job {
		int id;
		String request;
		byte[] picture;  // PNG, of games that have no picture anywhere else
		List<Uri> files = new ArrayList<>();
		Messenger reply;
	}

	/** Asks for the names and sizes of a job's files, in order and beside the main thread. */
	private final java.util.concurrent.ExecutorService asker = java.util.concurrent.Executors.newSingleThreadExecutor();
	private int turn;  // a cancel or an unbind drops the jobs still being asked about
	private final Handler ui = new Handler(Looper.getMainLooper(), this::handle);
	private final Messenger messenger = new Messenger(ui);
	private final ArrayDeque<Job> queue = new ArrayDeque<>();
	private final Set<String> packaged = new HashSet<>();
	private WebView web;
	/** Mega Drive, PC Engine, PlayStation, MSX, Apple II and DOS games start in the app's own cores, also here. */
	private NativeCore core;
	private boolean ready;
	private volatile Job current;
	// A page that never says ready (no engines, a broken install) answers the waiting jobs.
	private final Runnable unready = () -> {
		if (ready || web == null) return;
		for (Job j : queue) answer(j, "{\"ok\":false,\"reason\":\"engine\",\"frames\":0}");
		queue.clear();
		drop();
	};
	private final Runnable overdue = () -> {
		if (current == null) return;
		answer(current, "{\"ok\":false,\"reason\":\"timeout\",\"frames\":0}");
		current = null;
		restart();
	};

	@Override
	public IBinder onBind(Intent intent) {
		if (packaged.isEmpty()) listAssets(getAssets(), "player");
		return messenger.getBinder();
	}

	@Override
	public boolean onUnbind(Intent intent) {
		turn++;
		queue.clear();
		current = null;
		ui.removeCallbacks(overdue);
		drop();
		return false;
	}

	@Override
	public void onDestroy() {
		asker.shutdownNow();
		drop();
		super.onDestroy();
	}

	private boolean caller(int uid) {
		String[] names = getPackageManager().getPackagesForUid(uid);
		if (names == null) return false;
		for (String n : names) if (EngineActivity.mainApps(this).contains(n)) return true;
		return false;
	}

	private boolean handle(Message m) {
		if (m.what == MSG_CANCEL) {
			// The app is opening a game: drop the waiting checks and stop the running one.
			if (!caller(m.sendingUid)) return true;
			turn++;
			for (Job j : queue) answer(j, "{\"ok\":false,\"reason\":\"busy\",\"frames\":0}");
			queue.clear();
			if (current != null && web != null) web.evaluateJavascript("VuvoRetroCheckPage.cancel()", null);
			return true;
		}
		if (m.what != MSG_CHECK) return false;
		if (!caller(m.sendingUid) || m.replyTo == null) {
			Log.w(TAG, "check from an unknown app");
			return true;
		}
		Bundle b = m.getData();
		b.setClassLoader(getClassLoader());
		Job job = new Job();
		job.id = b.getInt("job", -1);
		job.reply = m.replyTo;
		Intent play = b.getParcelable("play");
		try {
			if (job.id < 0 || play == null || queue.size() >= MAX_QUEUE) throw new IllegalArgumentException("job");
			String system = play.getStringExtra(EngineActivity.EXTRA_SYSTEM);
			if (system == null || !EngineActivity.WEB_SYSTEMS.contains(system)) throw new IllegalArgumentException("system");
		} catch (Exception e) {
			unavailable(job, e);
			return true;
		}
		final int mine = turn;
		asker.execute(() -> {
			Exception bad = null;
			try {
				job.request = PlayerActivity.describe(getContentResolver(), play, job.files);
				if (b.getBoolean("shot")) job.request = new JSONObject(job.request).put("shot",true).put("retry",play.getBooleanExtra("longShot",false)).toString();
			} catch (Exception e) {
				bad = e;
			}
			final Exception problem = bad;
			ui.post(() -> {
				if (problem != null) unavailable(job, problem);
				else if (mine != turn) answer(job, "{\"ok\":false,\"reason\":\"busy\",\"frames\":0}");
				else {
					queue.add(job);
					next();
				}
			});
		});
		return true;
	}

	private void unavailable(Job job, Exception why) {
		Log.w(TAG, "bad check: " + why);
		answer(job, "{\"ok\":false,\"reason\":\"unavailable\",\"frames\":0}");
	}

	private void next() {
		if (current != null || queue.isEmpty()) return;
		if (web == null) { create(); return; }
		if (!ready) return;
		current = queue.poll();
		ui.postDelayed(overdue, JOB_LIMIT);
		web.evaluateJavascript("VuvoRetroCheckPage.run(" + current.id + "," + JSONObject.quote(current.request) + ")", null);
	}

	private void answer(Job job, String json) {
		if (job.reply == null) return;
		Message m = Message.obtain(null, MSG_RESULT);
		Bundle b = new Bundle();
		b.putInt("job", job.id);
		b.putString("result", json.length() > 400 ? "{\"ok\":false,\"reason\":\"engine\",\"frames\":0}" : json);
		if (job.picture != null && json.contains("\"ok\":true")) b.putByteArray("picture", job.picture);
		m.setData(b);
		try { job.reply.send(m); } catch (RemoteException gone) { /* the app went away */ }
	}

	@SuppressLint("SetJavaScriptEnabled")
	private void create() {
		ready = false;
		web = new WebView(this);
		WebSettings s = web.getSettings();
		s.setJavaScriptEnabled(true);
		s.setDomStorageEnabled(true);
		s.setAllowFileAccess(false);
		s.setAllowContentAccess(false);
		s.setMediaPlaybackRequiresUserGesture(true);
		s.setSupportMultipleWindows(false);
		web.addJavascriptInterface(new Host(), "VuvoRetroCheckHost");
		web.setWebViewClient(new Page());
		web.loadUrl(PAGE);
		ui.postDelayed(unready, 30_000);
	}

	private void drop() {
		ready = false;
		if (core != null) {
			core.close();
			core = null;
		}
		if (web != null) {
			web.destroy();
			web = null;
		}
	}

	private void restart() {
		drop();
		next();
	}

	private void listAssets(AssetManager assets, String dir) {
		try {
			String[] names = assets.list(dir);
			if (names == null) return;
			for (String n : names) {
				String path = dir + "/" + n;
				String[] sub = assets.list(path);
				if (sub != null && sub.length > 0) listAssets(assets, path);
				else packaged.add(path);
			}
		} catch (IOException e) {
			Log.w(TAG, "asset list: " + e);
		}
	}

	private static WebResourceResponse response(String mime, int code, InputStream body) {
		Map<String, String> headers = new HashMap<>();
		headers.put("Cache-Control", "no-store");
		return new WebResourceResponse(mime, code == 200 ? "UTF-8" : null, code, code == 200 ? "OK" : "Forbidden", headers, body);
	}

	private static String mimeOf(String path) {
		if (path.endsWith(".js")) return "application/javascript";
		if (path.endsWith(".css")) return "text/css";
		if (path.endsWith(".html")) return "text/html";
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
				boolean head = path.startsWith("vr/head/"), tail = path.startsWith("vr/tail/");
				if (head || tail || path.startsWith("vr/check/")) {
					String[] part = path.substring(head || tail ? "vr/head/".length() : "vr/check/".length()).split("/");
					Job job = current;
					if (job == null || part.length != 2 || Integer.parseInt(part[0]) != job.id) return denied;
					int n = Integer.parseInt(part[1]);
					if (n < 0 || n >= job.files.size()) return denied;
					if (tail) return response("application/octet-stream", 200, PlayerActivity.tail(getContentResolver(), job.files.get(n)));
					if (head) return response("application/octet-stream", 200, PlayerActivity.head(getContentResolver(), job.files.get(n)));
					// Large reads: the folder provider is slow with the WebView's small chunks.
					InputStream raw = getContentResolver().openInputStream(job.files.get(n));
					InputStream in = raw == null ? null : new java.io.BufferedInputStream(raw, 1 << 20);
					return in == null ? denied : response("application/octet-stream", 200, in);
				}
				if (!packaged.contains(path)) return denied;
				return response(mimeOf(path), 200, getAssets().open(path));
			} catch (NumberFormatException | IOException | SecurityException e) {
				Log.w(TAG, "serve: " + e.getClass().getSimpleName());
				return denied;
			}
		}

		@Override
		public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest r) {
			return true;
		}

		@Override
		public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
			// A game that crashed the engine counts as not starting; the next check gets a new page.
			ui.post(() -> {
				ui.removeCallbacks(overdue);
				if (current != null) answer(current, "{\"ok\":false,\"reason\":\"engine\",\"frames\":0}");
				current = null;
				if (web == view) web = null;
				view.destroy();
				ready = false;
				next();
			});
			return true;
		}
	}

	/** Calls from the check page. */
	private final class Host {
		@JavascriptInterface
		public void ready(boolean ok) {
			ui.post(() -> {
				if (!ok) {
					Log.w(TAG, "check page has no engines");
					for (Job j : queue) answer(j, "{\"ok\":false,\"reason\":\"engine\",\"frames\":0}");
					queue.clear();
					drop();
					return;
				}
				ready = true;
				next();
			});
		}

		/** native-cores.js asks: only the cores without a WebAssembly build. */
		@JavascriptInterface
		public boolean coreNative(String kind) {
			if ("nds".equals(kind)) return NativeCore.supported() && NativeCores.LOADED && NativeNds.LOADED;
			return "cores".equals(kind) && NativeCore.supported() && NativeCores.LOADED;
		}

		@JavascriptInterface
		public void corePort(String kind) {
			if (!coreNative(kind)) return;
			ui.post(() -> {
				if (web == null) return;
				if (core == null) core = new NativeCore(NativeCores.door(getContentResolver(), () -> {
					Job job = current;
					return job == null ? new ArrayList<>() : job.files;
				}), false);
				WebMessagePortCompat[] pair = WebViewCompat.createWebMessageChannel(web);
				core.adopt(pair[0]);
				WebViewCompat.postWebMessage(web, new WebMessageCompat("vuvo-core-port", new WebMessagePortCompat[]{pair[1]}),
						Uri.parse(ROOT.substring(0, ROOT.length() - 1)));
			});
		}

		/** The screen of the game being checked, before done(): only the VuvoRetro app gets it. */
		@JavascriptInterface
		public void picture(int job, String base64) {
			if (base64 == null || base64.length() > 400_000) return;
			final byte[] png;
			try { png = android.util.Base64.decode(base64, android.util.Base64.DEFAULT); } catch (IllegalArgumentException bad) { return; }
			ui.post(() -> { if (current != null && current.id == job) current.picture = png; });
		}

		@JavascriptInterface
		public void done(int job, String json) {
			ui.post(() -> {
				if (current == null || current.id != job) return;
				ui.removeCallbacks(overdue);
				String result = json == null ? "{\"ok\":false,\"reason\":\"engine\",\"frames\":0}" : json;
				// A game on the screen has the core: its check waits for the next time instead of failing.
				if (NativeCore.busy() && !result.contains("\"ok\":true") && current.request.matches("(?s).*\"system\":\"(md|pce|psx|msx|apple2|dos)\".*"))
					result = "{\"ok\":false,\"reason\":\"busy\",\"frames\":0}";
				answer(current, result);
				current = null;
				next();
			});
		}
	}
}
