// VuvoRetro Engine - one backup file with every save of this app, and putting it back.
// Copyright (C) 2026 GNSOFTECH. GNU General Public License 3.0 or later.
package com.gnsoftech.vuvoretro.engine;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.net.Uri;
import android.provider.DocumentsContract;
import android.util.Base64;
import android.util.Log;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import org.json.JSONException;
import org.json.JSONObject;
import org.ppsspp.ppsspp.R;

import java.io.BufferedOutputStream;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;
import java.text.DateFormat;
import java.text.SimpleDateFormat;
import java.util.Arrays;
import java.util.Collections;
import java.util.Date;
import java.util.HashMap;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.zip.ZipEntry;
import java.util.zip.ZipException;
import java.util.zip.ZipFile;
import java.util.zip.ZipOutputStream;

/**
 * The saves live in two places: the play page's IndexedDB (every system but PSP) and the PSP folder.
 * A backup is one ZIP the player puts wherever they like (system file picker, no storage permission):
 * vuvoretro-saves.json {format, created, items, games, psp}, web/N.json + web/N.bin (one database row;
 * saves.js reads and writes them) and psp/SAVEDATA/..., psp/PPSSPP_STATE/... It is complete in the
 * cache before a byte goes to the player's file, and a file to restore is checked whole before use.
 */
final class SaveBackup {
	private static final int CREATE = 41, OPEN = 42, FORMAT = 1, MAX_ENTRIES = 200_000;
	private static final long MAX_BYTES = 64L << 30;
	private static final String TAG = "VuvoRetroEngine", INFO = "vuvoretro-saves.json";
	private static final String ROOT = "https://appassets.androidplatform.net/";
	private static final String[] PSP = {"SAVEDATA", "PPSSPP_STATE"};
	private static final Pattern WEB = Pattern.compile("web/(0|[1-9][0-9]{0,5})\\.(json|bin)");

	private final Activity owner;
	private AlertDialog busy;
	private WebView web;
	private volatile boolean closed;
	/** Backup being written: the ZIP in the cache and where it goes. Guarded by this. */
	private ZipOutputStream out;
	private volatile File temp;
	private volatile Uri target;
	/** Backup being put back. */
	private volatile ZipFile source;
	/** PSP files of that backup, written as ".part" beside their places. */
	private final java.util.List<File> parts = Collections.synchronizedList(new java.util.ArrayList<>());

	SaveBackup(Activity owner) {
		this.owner = owner;
	}

	// ---- the player's choice -------------------------------------------------------------------

	void backup() {
		if (playing()) return;
		String name = "VuvoRetro-saves-" + new SimpleDateFormat("yyyyMMdd-HHmm", Locale.US).format(new Date()) + ".zip";
		pick(new Intent(Intent.ACTION_CREATE_DOCUMENT).setType("application/zip").putExtra(Intent.EXTRA_TITLE, name), CREATE);
	}

	void restore() {
		if (playing()) return;
		// Any type: some file apps name a ZIP differently. The content is checked after picking.
		pick(new Intent(Intent.ACTION_OPEN_DOCUMENT).setType("*/*"), OPEN);
	}

	private void pick(Intent intent, int code) {
		try {
			owner.startActivityForResult(intent.addCategory(Intent.CATEGORY_OPENABLE), code);
		} catch (RuntimeException none) {
			tell(R.string.vr_saves_failed);
		}
	}

	private boolean playing() {
		if (busy != null) return true;
		if (PlayerActivity.open == 0) return false;
		tell(R.string.vr_saves_playing);
		return true;
	}

	void result(int code, int status, Intent data) {
		Uri uri = status == Activity.RESULT_OK && data != null ? data.getData() : null;
		if (uri == null || busy != null || closed) return;
		if (code == CREATE) {
			busy(R.string.vr_saves_backing_up);
			target = uri;
			work(this::start);
		} else if (code == OPEN) {
			busy(R.string.vr_saves_restoring);
			work(() -> look(uri));
		}
	}

	// ---- backup --------------------------------------------------------------------------------

	private void start() throws IOException {
		temp = new File(owner.getCacheDir(), "saves-backup.zip");
		synchronized (this) {
			out = new ZipOutputStream(new BufferedOutputStream(new FileOutputStream(temp), 1 << 16));
		}
		page("backup");
	}

	/** The page has handed over every row: add the PSP folder, finish the ZIP and copy it to the player's file. */
	private void finish(int items, int games) throws IOException, JSONException {
		int psp = 0;
		synchronized (this) {
			if (out == null) return;
			out.closeEntry();
			File base = pspFolder(owner);
			for (String dir : PSP) psp += add(new File(base, dir), "psp/" + dir);
			out.putNextEntry(new ZipEntry(INFO));
			out.write(new JSONObject().put("format", FORMAT).put("app", owner.getPackageName())
					.put("created", System.currentTimeMillis()).put("items", items).put("games", games).put("psp", psp)
					.toString().getBytes(StandardCharsets.UTF_8));
			out.closeEntry();
			out.close();
			out = null;
		}
		// What could not be put back later is not given out as a backup: the same check as before a restore.
		try (ZipFile made = new ZipFile(temp)) { check(made); }
		if (items == 0 && psp == 0) {
			drop();
			ui(() -> tell(R.string.vr_saves_none));
			return;
		}
		try (InputStream in = new FileInputStream(temp); OutputStream to = owner.getContentResolver().openOutputStream(target, "wt")) {
			if (to == null) throw new IOException("no file");
			copy(in, to, Long.MAX_VALUE);
		}
		target = null;  // written: from here on it is the player's
		drop();
		ui(() -> tell(R.string.vr_saves_backed_up));
	}

	private int add(File file, String name) throws IOException {
		File[] inside = file.listFiles();
		if (inside == null) {
			if (!file.isFile() || file.getName().endsWith(".part")) return 0;
			out.putNextEntry(new ZipEntry(name));
			try (InputStream in = new FileInputStream(file)) { copy(in, out, Long.MAX_VALUE); }
			out.closeEntry();
			return 1;
		}
		int n = 0;
		for (File f : inside) n += add(f, name + "/" + f.getName());
		return n;
	}

	/** Clears what a run left: the cache copy, and after a failed backup the empty file it was meant for. */
	private void drop() {
		synchronized (parts) {
			for (File f : parts) new File(f.getPath() + ".part").delete();
			parts.clear();
		}
		synchronized (this) {
			if (out != null) { try { out.close(); } catch (IOException ignored) { } }
			out = null;
		}
		File t = temp;
		temp = null;
		if (t != null) t.delete();
		Uri unfinished = target;
		target = null;
		if (unfinished == null) return;
		try { DocumentsContract.deleteDocument(owner.getContentResolver(), unfinished); }
		catch (Exception kept) { Log.w(TAG, "empty backup file stays: " + kept); }
	}

	// ---- restore -------------------------------------------------------------------------------

	/** Copies the picked file into the cache, checks all of it and asks before anything is replaced. */
	private void look(Uri uri) throws IOException, JSONException {
		temp = new File(owner.getCacheDir(), "saves-restore.zip");
		try (InputStream in = owner.getContentResolver().openInputStream(uri); OutputStream to = new FileOutputStream(temp)) {
			if (in == null) throw new IOException("no file");
			copy(in, to, MAX_BYTES);
		}
		JSONObject info;
		try {
			source = new ZipFile(temp);
			info = check(source);
		} catch (ZipException | JSONException | IllegalArgumentException other) {
			Log.w(TAG, "not a backup: " + other);
			closeSource();
			drop();
			ui(() -> tell(R.string.vr_saves_not_backup));
			return;
		}
		// All of it has to fit beside what is there, so that nothing stops halfway.
		if (owner.getFilesDir().getUsableSpace() < info.getLong("total") + (64L << 20)) throw new IOException("no space");
		String when = DateFormat.getDateTimeInstance(DateFormat.MEDIUM, DateFormat.SHORT).format(new Date(info.getLong("created")));
		String message = owner.getString(R.string.vr_saves_confirm, when, info.getInt("games"), info.getInt("psp"));
		ui(() -> {
			idle();
			busy = new AlertDialog.Builder(owner).setMessage(message).setCancelable(false)
					.setNegativeButton(android.R.string.cancel, (d, w) -> { busy = null; closeSource(); drop(); })
					.setPositiveButton(R.string.vr_saves_restore, (d, w) -> {
						busy = null;
						busy(R.string.vr_saves_restoring);
						work(() -> { preparePsp(); page("restore"); });
					}).show();
		});
	}

	/** Every entry has an expected name and reads to its end (checksums included); sizes stay sane. */
	private static JSONObject check(ZipFile zip) throws IOException, JSONException {
		ZipEntry head = zip.getEntry(INFO);
		if (head == null || zip.size() > MAX_ENTRIES) throw new ZipException("no list");
		JSONObject info = new JSONObject(new String(read(zip, head, 4096), StandardCharsets.UTF_8));
		if (info.getInt("format") != FORMAT) throw new ZipException("format " + info.optInt("format"));
		int items = info.getInt("items"), psp = 0, json = 0, bin = 0;
		info.getInt("games");
		info.getLong("created");
		long total = 0;
		byte[] buffer = new byte[1 << 16];
		for (ZipEntry e : Collections.list(zip.entries())) {
			String name = e.getName();
			Matcher row = WEB.matcher(name);
			if (row.matches()) {
				if (Integer.parseInt(row.group(1)) >= items) throw new ZipException("row");
				if ("json".equals(row.group(2))) json++; else bin++;
			} else if (name.startsWith("psp/")) {
				pspName(name);
				psp++;
			} else if (!name.equals(INFO)) throw new ZipException("name");
			try (InputStream in = zip.getInputStream(e)) {
				for (int n; (n = in.read(buffer)) > 0; ) if ((total += n) > MAX_BYTES) throw new ZipException("size");
			}
		}
		if (json != items || bin != items || psp != info.getInt("psp")) throw new ZipException("incomplete");
		return info.put("total", total);
	}

	/** "psp/SAVEDATA/X/Y" as a path below the PSP folder; anything that could leave it is refused. */
	private static String pspName(String name) throws ZipException {
		String[] part = name.split("/", -1);
		boolean good = part.length >= 3 && part.length <= 12 && Arrays.asList(PSP).contains(part[1]);
		for (String p : part) if (p.isEmpty() || p.equals(".") || p.equals("..") || p.indexOf('\\') >= 0 || p.indexOf(0) >= 0 || p.length() > 200) good = false;
		if (!good) throw new ZipException("psp name");
		return name.substring(4);
	}

	/** The PSP files beside the ones in use, before the page changes anything: what can fail, fails here. */
	private void preparePsp() throws IOException {
		File base = pspFolder(owner);
		String inside = base.getCanonicalPath() + File.separator;
		parts.clear();
		for (ZipEntry e : Collections.list(source.entries())) {
			if (!e.getName().startsWith("psp/")) continue;
			File file = new File(base, pspName(e.getName())), part = new File(file.getPath() + ".part");
			if (!file.getCanonicalPath().startsWith(inside)) throw new IOException("psp path");
			File dir = file.getParentFile();
			if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("psp folder");
			parts.add(file);
			try (InputStream in = source.getInputStream(e); OutputStream to = new FileOutputStream(part)) { copy(in, to, MAX_BYTES); }
		}
	}

	/** The page has written its rows: now the PSP files take their places. left: saves this version cannot open. */
	private void finishRestore(int left) throws IOException {
		for (File file : parts) Files.move(new File(file.getPath() + ".part").toPath(), file.toPath(), StandardCopyOption.REPLACE_EXISTING);
		parts.clear();
		closeSource();
		drop();
		ui(() -> tell(left > 0 ? owner.getString(R.string.vr_saves_restored) + "\n\n" + owner.getString(R.string.vr_saves_left, left)
				: owner.getString(R.string.vr_saves_restored)));
	}

	private void closeSource() {
		ZipFile z = source;
		source = null;
		if (z != null) { try { z.close(); } catch (IOException ignored) { } }
	}

	// ---- the page that holds the database ------------------------------------------------------

	@SuppressLint("SetJavaScriptEnabled")
	private void page(String mode) {
		ui(() -> {
			web = new WebView(owner);
			web.getSettings().setJavaScriptEnabled(true);
			web.getSettings().setDomStorageEnabled(true);
			web.getSettings().setDatabaseEnabled(true);
			web.getSettings().setAllowFileAccess(false);
			web.getSettings().setAllowContentAccess(false);
			web.addJavascriptInterface(new Bridge(), "VuvoRetroSaves");
			web.setWebViewClient(new Client());
			web.loadUrl(ROOT + "player/saves.html#" + mode);
		});
	}

	private final class Client extends WebViewClient {
		@Override
		public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest r) {
			String path = String.valueOf(r.getUrl().getPath());
			boolean ours = "GET".equals(r.getMethod()) && r.getUrl().toString().startsWith(ROOT);
			try {
				if (ours && (path.equals("/player/saves.html") || path.equals("/player/saves.js") || path.equals("/player/engines.js")))
					return answer(path.endsWith(".js") ? "application/javascript" : "text/html", owner.getAssets().open(path.substring(1)));
				ZipFile zip = source;
				if (ours && zip != null && path.startsWith("/vr/")) {
					String name = path.substring(4);
					ZipEntry e = name.equals(INFO) || WEB.matcher(name).matches() ? zip.getEntry(name) : null;
					if (e != null) return answer(name.endsWith(".json") ? "application/json" : "application/octet-stream", zip.getInputStream(e));
				}
			} catch (IOException | IllegalStateException e) {
				Log.w(TAG, "saves page: " + e);
			}
			return new WebResourceResponse("text/plain", null, 403, "Forbidden", new HashMap<>(), new ByteArrayInputStream(new byte[0]));
		}

		@Override
		public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest r) {
			return true;
		}

		@Override
		public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
			failed(new IOException("page gone"));
			return true;
		}
	}

	private static WebResourceResponse answer(String mime, InputStream body) {
		HashMap<String, String> headers = new HashMap<>();
		headers.put("Cache-Control", "no-store");
		return new WebResourceResponse(mime, "UTF-8", 200, "OK", headers, body);
	}

	/** Calls from saves.js. A row is item() followed by its bytes() in order. */
	private final class Bridge {
		@JavascriptInterface
		public boolean item(int n, String json) {
			synchronized (SaveBackup.this) {
				if (out == null || n < 0) return false;
				try {
					if (n > 0) out.closeEntry();
					out.putNextEntry(new ZipEntry("web/" + n + ".json"));
					out.write(json.getBytes(StandardCharsets.UTF_8));
					out.closeEntry();
					out.putNextEntry(new ZipEntry("web/" + n + ".bin"));
					return true;
				} catch (IOException e) {
					failed(e);
					return false;
				}
			}
		}

		@JavascriptInterface
		public boolean bytes(String base64) {
			synchronized (SaveBackup.this) {
				if (out == null) return false;
				try {
					out.write(Base64.decode(base64, Base64.DEFAULT));
					return true;
				} catch (IOException | IllegalArgumentException e) {
					failed(e);
					return false;
				}
			}
		}

		@JavascriptInterface
		public void done(int items, int games, int left) {
			boolean back = source != null;
			work(() -> { if (back) finishRestore(left); else finish(items, games); });
		}

		@JavascriptInterface
		public void fail(String why) {
			failed(new IOException("page: " + why));
		}
	}

	// ---- small parts ---------------------------------------------------------------------------

	private interface Job { void run() throws Exception; }

	private void work(Job job) {
		new Thread(() -> {
			try { job.run(); } catch (Exception e) { failed(e); }
		}, "VuvoRetro-saves").start();
	}

	private void failed(Exception e) {
		Log.w(TAG, "saves: " + e);
		ui(() -> {
			if (busy == null) return;  // told already
			closeSource();
			drop();
			tell(R.string.vr_saves_failed);
		});
	}

	private void ui(Runnable r) {
		owner.runOnUiThread(() -> { if (!closed) r.run(); });
	}

	private void idle() {
		if (busy != null) busy.dismiss();
		busy = null;
		if (web != null) web.destroy();
		web = null;
	}

	private void busy(int text) {
		idle();
		busy = new AlertDialog.Builder(owner).setMessage(text).setCancelable(false).show();
	}

	private void tell(int text) {
		tell(owner.getString(text));
	}

	private void tell(String text) {
		idle();
		new AlertDialog.Builder(owner).setMessage(text).setPositiveButton(android.R.string.ok, null).show();
	}

	void close() {
		idle();
		closed = true;
		closeSource();
		drop();
	}

	private static void copy(InputStream in, OutputStream to, long max) throws IOException {
		byte[] buffer = new byte[1 << 16];
		long total = 0;
		for (int n; (n = in.read(buffer)) > 0; ) {
			if ((total += n) > max) throw new IOException("too large");
			to.write(buffer, 0, n);
		}
	}

	private static byte[] read(ZipFile zip, ZipEntry e, int max) throws IOException {
		ByteArrayOutputStream b = new ByteArrayOutputStream();
		try (InputStream in = zip.getInputStream(e)) { copy(in, b, max); }
		return b.toByteArray();
	}

	/** The PSP folder PPSSPP uses (EngineActivity chose its parent before the first PSP game). */
	static File pspFolder(Activity owner) throws IOException {
		File marker = new File(owner.getFilesDir(), "memstick_dir.txt");
		File dir = marker.isFile() ? new File(new String(Files.readAllBytes(marker.toPath()), StandardCharsets.UTF_8).trim())
				: EngineActivity.memstick(owner);
		return dir.getName().equalsIgnoreCase("PSP") ? dir : new File(dir, "PSP");
	}
}
