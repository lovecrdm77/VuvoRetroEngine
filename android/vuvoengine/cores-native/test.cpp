// Checks jni.cpp without the app: test <core> <kind> <game> [picture.ppm], or for our two test discs
// (make-disc.cjs): test disc [picture.ppm]. Run in the folder of the core libraries. Prints numbers only.
#define VUVO_TEST
#include "jni.cpp"
#include <chrono>
#include <thread>
#include <cstdio>
#include <cstdlib>
#include <fcntl.h>

static int bad = 0;
static void check(bool ok, const char* what) { printf("%s %s\n", ok ? "ok  " : "FAIL", what); bad += !ok; }
static std::vector<uint8_t> ask(std::vector<uint8_t> q) { return handle(q.data(), q.size()); }
static std::vector<uint8_t> frame(uint32_t held) { std::vector<uint8_t> q(8, 0); q[0] = Frame; memcpy(&q[4], &held, 4); return ask(q); }
// The frame counter is the host's own and differs after a load.
static size_t pictureEnd(const std::vector<uint8_t>& a) { return 28 + (size_t)get32(&a[4]) * get32(&a[8]) * 4; }
static bool samePicture(const std::vector<uint8_t>& a, const std::vector<uint8_t>& b) {
	return a[0] == 0 && b[0] == 0 && !memcmp(&a[4], &b[4], 8) && !memcmp(&a[28], &b[28], pictureEnd(a) - 28);
}
static double loudness(const std::vector<uint8_t>& a) {
	double sum = 0; size_t at = pictureEnd(a), n = (a.size() - at) / 2;
	for (size_t i = 0; i < n; i++) { int16_t v; memcpy(&v, &a[at + i * 2], 2); sum += std::abs(v); }
	return n ? sum / n : 0;
}
static void write(const std::vector<uint8_t>& a, const char* path) {
	FILE* out = fopen(path, "wb");
	if (!out) return;
	uint32_t w = get32(&a[4]), h = get32(&a[8]);
	fprintf(out, "P6\n%u %u\n255\n", w, h);
	for (uint32_t i = 0; i < w * h; i++) fwrite(&a[28 + i * 4], 1, 3, out);
	fclose(out);
}
static uint32_t at(const std::vector<uint8_t>& a, unsigned x, unsigned y) { return get32(&a[28 + (y * get32(&a[4]) + x) * 4]) & 0xf8f8f8; }
static void give(std::initializer_list<const char*> names) {
	unload();
	dropFiles();
	for (auto* n : names) { int fd = ::open(n, O_RDONLY); files.push_back({n, "", fd, (int64_t)lseek64(fd, 0, SEEK_END)}); }
}
static int play(const char* picture) {
	const std::vector<uint8_t> open{Open, PlayStation, 0, 0, 1}, ask0{Disc, 0, 0, 0, 255, 255, 255, 255};
	const uint32_t one = 0x308020, two = 0xa04020;
	auto run = [](int n, uint32_t held = 0) { std::vector<uint8_t> r; for (int i = 0; i < n; i++) r = frame(held); return r; };
	auto change = [](uint8_t n) { return ask({Disc, 0, 0, 0, n, 0, 0, 0}); };
	check(ask(open)[0] == 1, "no files: refused");
	give({"vuvo-1.cue"});
	check(ask(open)[0] == 1, "a sheet without its track is refused");
	give({"vuvo-1.cue", "vuvo-1.bin", "vuvo-2.cue", "vuvo-2.bin"});
	if (getenv("SAME")) for (auto& f : files) if (ends(f.name, ".bin")) f.name = "game.bin";  // as in two folders
	auto o = ask(open);
	check(o[0] == 0, "two discs open");
	if (o[0]) return 1;
	auto d = ask(ask0);
	check(d[0] == 0 && get32(&d[4]) == 2 && get32(&d[8]) == 0, "two discs, the first in the drive");
	auto t = std::chrono::steady_clock::now();
	auto r = run(300);
	printf("state %u battery %u rate %u, %ux%u, %.2f ms a frame\n", get32(&o[4]), get32(&o[8]), get32(&o[12]), get32(&r[4]), get32(&r[8]),
		std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - t).count() / 300);
	check(at(r, 160, 100) == one, "disc 1 is read");
	// Page button -> block on the screen (the pad's own order, see make-disc.cjs).
	const int block[14] = {13, 14, 0, 3, 5, 7, 4, 6, 11, 10, 12, 15, 8, 9};
	int wrong = 0;
	for (int b = 0; b < 14; b++) {
		auto p = run(40, 1u << b);
		for (int i = 0; i < 16; i++) wrong += (at(p, 40 + i * 16, 200) == 0xf8f8f8) != (i == block[b]);
		if (b == 12 && picture) write(p, picture);
	}
	check(!wrong, "all 14 buttons reach the game");
	run(40);
	uint8_t* card = core.memory ? (uint8_t*)core.memory(0) : nullptr;
	if (card) card[0x2000] = 0x5a;
	auto first = ask({Save, 0, 0, 0});
	// The lid stays open two seconds of real time.
	check(change(1)[0] == 0, "disc 2 goes in");
	t = std::chrono::steady_clock::now();
	while (std::chrono::steady_clock::now() - t < std::chrono::milliseconds(3500)) r = frame(0);
	r = run(300);
	check(at(r, 160, 100) == two, "disc 2 is read");
	auto second = ask({Save, 0, 0, 0});
	auto load = [](const std::vector<uint8_t>& saved) {
		std::vector<uint8_t> q{Load, 0, 0, 0};
		q.insert(q.end(), &saved[4], &saved[8]);
		q.insert(q.end(), saved.begin() + 12, saved.end());
		return ask(q)[0];
	};
	std::vector<std::vector<uint8_t>> after;
	for (int i = 0; i < 120; i++) after.push_back(frame(0));
	check(ask(open)[0] == 0 && load(second) == 0, "a save with disc 2 loads in a new game");
	d = ask(ask0);
	check(get32(&d[8]) == 1, "disc 2 is in the drive again");
	wrong = 0;
	for (int i = 0; i < 120; i++) wrong += !samePicture(frame(0), after[i]);
	printf("after loading: %d of 120 pictures differ\n", wrong);
	check(!wrong, "the game goes on the same after loading");
	double speed;
	r = frame(0);
	memcpy(&speed, &r[20], 8);
	check(speed > 50 && speed < 61 && r[3], "with its speed and shape");
	r = run(300);
	check(at(r, 160, 100) == two, "disc 2 is read after loading");
	check(load(first) == 0 && at(run(300), 160, 100) == one, "the save with disc 1 brings disc 1 back");
	card = core.memory ? (uint8_t*)core.memory(0) : nullptr;
	check(card && card[0x2000] == 0x5a, "the memory card comes back with the save");
	// Changed in a paused game, saved and left before it runs again.
	check(change(1)[0] == 0 && get32(&ask(ask0)[8]) == 1, "disc 2 is asked for in a paused game");
	std::this_thread::sleep_for(std::chrono::milliseconds(2500));
	auto waiting = ask({Save, 0, 0, 0});
	run(60);
	t = std::chrono::steady_clock::now();
	while (std::chrono::steady_clock::now() - t < std::chrono::milliseconds(3500)) r = frame(0);
	check(at(run(300), 160, 100) == two, "the game sees the change when it runs again");
	check(ask(open)[0] == 0 && load(waiting) == 0 && get32(&ask(ask0)[8]) == 1, "the change waits in the save");
	run(60);
	t = std::chrono::steady_clock::now();
	while (std::chrono::steady_clock::now() - t < std::chrono::milliseconds(3500)) r = frame(0);
	check(at(run(300), 160, 100) == two, "and is made after loading");
	// At the app's own speed, with a save in between.
	check(ask(open)[0] == 0 && at(run(300), 160, 100) == one, "disc 1 again");
	check(change(1)[0] == 0, "disc 2 goes in at the app's speed");
	auto next = std::chrono::steady_clock::now();
	for (int i = 0; i < 900; i++) {
		r = frame(0);
		if (i == 360) ask({Save, 0, 0, 0});
		if (at(r, 160, 100) == two) { printf("seen after %d frames\n", i); break; }
		std::this_thread::sleep_until(next += std::chrono::microseconds(16667));
	}
	check(at(r, 160, 100) == two, "disc 2 is read at the app's speed");
	check(change(2)[0] == 1, "a disc that is not there is refused");
	for (int i = 0; i < 20; i++) if (ask(open)[0] || run(3)[0]) { check(false, "opens 20 times"); break; }
	give({"vuvo-1.cue", "vuvo-1.bin"});
	check(ask(open)[0] == 0 && load(second) == 1, "a save with a missing disc is refused");
	give({"vuvo-2.bin"});
	check(ask(open)[0] == 0 && at(run(300), 160, 100) == two, "a raw image alone opens");
	give({"vuvo-2.cue", "vuvo-2.bin"});
	files[1].name = "renamed.bin";
	check(ask(open)[0] == 0 && at(run(300), 160, 100) == two, "a sheet whose image was renamed opens");
	unload();
	dropFiles();
	printf("%s\n", bad ? "FAILED" : "PASSED");
	return bad != 0;
}
// test msx <machine> <role>:<file> ...: runs one MSX game for 25 seconds of its time (FRAMES: more), pressing
// a key now and then, and prints one line: opened, colours and changes of the picture, sound, the last state, ms.
// test apple <machine> <role>:<disk> ...: the same for an Apple II game.
static int msx(int argc, char** argv) {
	const bool apple = !strcmp(argv[1], "apple");
	std::vector<uint8_t> q{Open, (uint8_t)(apple ? Apple2 : Msx), 0, 0, 'V', (uint8_t)(apple ? 'A' : 'M'), (uint8_t)(apple ? 'P' : 'S'), (uint8_t)(apple ? '2' : 'X'), (uint8_t)atoi(argv[2]), (uint8_t)(argc - 3), 0, 0};
	const char* picture = getenv("PICTURE");
	for (int i = 3; i < argc; i++) {
		const char* path = strchr(argv[i], ':') + 1;
		FILE* f = fopen(path, "rb");
		if (!f) return 2;
		std::vector<uint8_t> all;
		for (int c; (c = fgetc(f)) != EOF;) all.push_back((uint8_t)c);
		fclose(f);
		const size_t at = q.size();
		q.resize(at + 8);
		q[at] = (uint8_t)atoi(argv[i]);
		const char* kinds[] = {".dsk", ".do", ".po", ".nib", ".woz", ".2mg"};
		if (apple) for (int k = 0; k < 6; k++) if (strlen(path) > 4 && !strcasecmp(path + strlen(path) - strlen(kinds[k]), kinds[k])) q[at + 1] = (uint8_t)k;
		put32(q, at + 4, (uint32_t)all.size());
		q.insert(q.end(), all.begin(), all.end());
		while (q.size() & 3) q.push_back(0);
	}
	if (ask(q)[0]) { printf("open 0\n"); return 1; }
	// The same game a second time in this process: it must run just as well.
	if (getenv("AGAIN")) {
		for (int i = 0; i < 900; i++) frame(i > 400 && i % 100 < 8);
		ask({Save, 0, 0, 0});
		unload();
		if (ask(q)[0]) { printf("open again 0\n"); return 1; }
	}
	int changes = 0, most = 0, late = 0;
	double loud = 0;
	std::vector<uint8_t> last = frame(0), r;
	auto t = std::chrono::steady_clock::now();
	const int frames = getenv("FRAMES") ? atoi(getenv("FRAMES")) : 1500, half = frames / 2;
	// Space, RETURN, 1, down, space, Y, F1, N.
	uint8_t press[] = {69, 39, 12, 75, 69, 32, 1, 59};
	const int every = getenv("EVERY") ? atoi(getenv("EVERY")) : 100, from = getenv("FROM") ? atoi(getenv("FROM")) : 400;
	int in = 0;
	const bool pad = getenv("PAD");  // as a player with the pad only: button 1, now and then RETURN (Y)
	for (int i = 0; i < frames; i++) {
		std::vector<uint8_t> held(21, 0);
		held[0] = Frame;
		const int key = press[i / every % 8];
		if (!getenv("NOKEY") && i > from && i % every < 8) { if (pad) put32(held, 4, i / every % 3 == 1 ? 1u << 11 : 1u); else held[8 + (key >> 3)] |= 1 << (key & 7); }
		// ONCE=<picture>:<key>: one press only, to find moments a computer does not like.
		if (const char* once = getenv("ONCE")) {
			const int at = atoi(once), k = atoi(strchr(once, ':') + 1);
			std::fill(held.begin() + 4, held.end(), 0);
			if (i >= at && i < at + 8) held[8 + (k >> 3)] |= 1 << (k & 7);
		}
		// PRESSES=<picture>:<buttons in hex>,...: exactly these, eight pictures each.
		if (const char* p = getenv("PRESSES")) {
			std::fill(held.begin() + 4, held.end(), 0);
			for (; *p; p = strchr(p, ',') ? strchr(p, ',') + 1 : p + strlen(p)) {
				const int at = atoi(p);
				if (i >= at && i < at + 8) put32(held, 4, (uint32_t)strtoul(strchr(p, ':') + 1, nullptr, 16));
			}
		}
		r = ask(held);
		if (r[19] != in) { in = r[19]; printf("<%d:%d>", i, in); }
		loud += loudness(r);
		if (i % 10) continue;
		if (!samePicture(r, last)) { changes++; if (i > half) late++; }
		last = r;
		if (i % 100 == 0) {
			std::vector<uint32_t> seen;
			for (size_t p = 28; p < pictureEnd(r); p += 4) { uint32_t v = get32(&r[p]); if (std::find(seen.begin(), seen.end(), v) == seen.end()) seen.push_back(v); if (seen.size() > 64) break; }
			most = std::max<int>(most, seen.size());
		}
	}
	const double ms = std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - t).count() / frames;
	// The BASIC prompt or a blank page at the end: few dots differ from the most common colour.
	std::vector<uint32_t> colours;
	std::vector<int> count;
	for (size_t p = 28; p < pictureEnd(r); p += 4) {
		uint32_t v = get32(&r[p]);
		size_t k = std::find(colours.begin(), colours.end(), v) - colours.begin();
		if (k == colours.size()) { if (k > 64) continue; colours.push_back(v); count.push_back(0); }
		count[k]++;
	}
	const double plain = *std::max_element(count.begin(), count.end()) * 4.0 / (pictureEnd(r) - 28);
	if (picture) write(r, picture);
	// What stands on a text screen at the end: the prompt of the computer, not a game.
	const std::vector<uint8_t> all = ask({Save, 0, 0, 0});
	const char* words[] = {"Disk BASIC", "Ok   ", "Syntax error", "Illegal function", "Out of memory", "File not found", "Disk I/O", "Type mismatch", "Disk offline", "Missing operand", "Undefined line", "Overflow", "Subscript", "Bad file", "File not", "Press any key", "PUSH", "Push", "SPACE", "space"};
	for (const char* w : words)
		if (std::search(all.begin(), all.end(), w, w + strlen(w)) != all.end()) printf("[%s]", w);
	if (getenv("TEXT")) for (size_t i = 0; i + 12 < all.size(); i++) {
		size_t n = 0;
		while (i + n < all.size() && all[i + n] >= 32 && all[i + n] < 127) n++;
		if (n >= 200) { fprintf(stderr, "%.*s\n", (int)std::min<size_t>(n, 1000), (const char*)&all[i]); }
		i += n;
	}
	printf(" ");
	printf("open 1 colours %d changes %d late %d sound %.0f plain %.3f ms %.2f saves %u\n", most, changes, late, loud / frames, plain, ms, (unsigned)core.savesSize());
	unload();
	return 0;
}
// test apple own <role>:<file> ...: our three disks (make-apple.cjs) with the ROMs of an IIe.
// test apple ask <role>:<file> ...: the five disks that ask for the fourth.
static int apple(int argc, char** argv) {
	std::vector<uint8_t> q{Open, Apple2, 0, 0, 'V', 'A', 'P', '2', 0, (uint8_t)(argc - 3), 0, 0};
	for (int i = 3; i < argc; i++) {
		FILE* f = fopen(strchr(argv[i], ':') + 1, "rb");
		if (!f) return 2;
		const size_t at = q.size();
		q.resize(at + 8);
		q[at] = (uint8_t)atoi(argv[i]);
		for (int c; (c = fgetc(f)) != EOF;) q.push_back((uint8_t)c);
		fclose(f);
		put32(q, at + 4, (uint32_t)(q.size() - at - 8));
		while (q.size() & 3) q.push_back(0);
	}
	// Some pictures with one button or key held, then some without.
	auto run = [](int n, uint32_t buttons = 0, int key = 0) {
		std::vector<uint8_t> held(21, 0), r;
		held[0] = Frame;
		put32(held, 4, buttons);
		if (key) held[8 + (key >> 3)] |= 1 << (key & 7);
		while (n--) r = ask(held);
		return r;
	};
	// A letter in line 21 of the text.
	auto letter = [](const std::vector<uint8_t>& p, int column) {
		std::string s;
		for (int y = 168; y < 176; y++) for (int x = 0; x < 14; x++) s += at(p, column * 14 + x, y) ? '#' : '.';
		return s;
	};
	auto change = [](uint8_t n) { return ask({Disc, 0, 0, 0, n, 0, 0, 0}); };
	if (!strcmp(argv[2], "ask")) {
		check(ask(q)[0] == 0, "opens");
		auto p = run(600);
		int keys = 0;
		double slow = 0;
		while (p[19] == 1 && keys < 6) {
			run(6, 0, 69);
			keys++;
			for (int i = 0; i < 300 && p[19] == 1; i++) {
				const auto t = std::chrono::steady_clock::now();
				p = run(1);
				slow = std::max(slow, std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - t).count());
			}
		}
		printf("disk %d after %d keys, longest picture %.0f ms\n", p[19], keys, slow);
		check(p[19] == 4, "the disk it asks for goes in by itself");
		check(keys <= 2, "at the second key");
		p = run(300);
		check(p[19] == 4, "and stays");
		if (const char* f = getenv("PICTURE")) write(p, f);
		unload();
		printf("%s\n", bad ? "FAILED" : "PASSED");
		return bad != 0;
	}
	const int RETURN = 39, ONE = 12, TWO = 13, A = 41;
	check(ask(q)[0] == 0, "opens");
	auto p = run(600);
	check(p[0] == 0 && get32(&p[4]) == 560 && get32(&p[8]) == 192, "560x192");
	check(p[19] == 1, "the first disk is in");
	const std::string one = letter(p, 5), mid = letter(p, 19), off = letter(p, 22);
	auto state = ask({Save, 0, 0, 0});
	run(6, 0, ONE);
	check(letter(p = run(6), 11) == one, "types 1, and disk 1 is the one that was read");
	run(6, 0, TWO);
	const std::string two = letter(run(6), 11);
	check(two != one, "types 2");
	p = run(10, 32);
	check(letter(p, 19) != mid && letter(p, 20) == mid, "the stick goes left");
	p = run(10, 128);
	check(letter(p, 19) == mid && letter(p, 20) != mid, "the stick goes down");
	p = run(10, 1);
	check(letter(p, 22) != off && letter(p, 23) == off, "button 0");
	p = run(10, 2);
	check(letter(p, 22) == off && letter(p, 23) != off, "button 1");
	p = run(10, 1u << 11);
	check(letter(run(6), 22) == off, "Y is RETURN and no button");
	check(ask({Disc, 0, 0, 0, 255, 255, 255, 255})[4] == 4, "three disks and an empty one");
	check(change(1)[0] == 0, "changes the disk");
	run(6, 0, RETURN);
	p = run(200);
	check(letter(p, 5) == two && p[19] == 2, "reads disk 2");
	std::vector<uint8_t> load{Load, 0, 0, 0};
	load.insert(load.end(), &state[4], &state[8]);
	load.insert(load.end(), state.begin() + 12, state.end());
	check(ask(load)[0] == 0, "loads");
	p = run(6);
	check(letter(p, 5) == one && p[19] == 1, "the disk of that moment is back");
	run(6, 0, RETURN);
	check(letter(run(200), 5) == one, "and is read");
	// The same steps after the same state must come out the same.
	std::vector<std::vector<uint8_t>> first;
	for (int round = 0; round < 2; round++) {
		if (round) check(ask(q)[0] == 0, "opens again");
		check(ask(load)[0] == 0, "loads again");
		for (int i = 0; i < 120; i++) {
			p = run(1, i % 40 < 10 ? 32 : 0, i % 50 < 5 ? A : 0);
			if (!round) first.push_back(p);
			else if (i && !samePicture(p, first[i])) { check(false, "goes on the same in a new core"); break; }
		}
	}
	check(ask({Reset, 0, 0, 0})[0] == 0, "resets");
	check(letter(run(600), 5) == one, "starts again");
	load.resize(24);
	check(ask(load)[0] == 1, "a cut save is refused");
	for (int i = 0; i < 20; i++) if (ask(q)[0] || run(1)[0]) { check(false, "opens 20 times"); break; }
	unload();
	printf("%s\n", bad ? "FAILED" : "PASSED");
	return bad != 0;
}
// dos pace <busy.zip>: as a phone plays it, a picture when its time has come; how many came late.
// dos own <own.zip>: our own game. dos <zip> <title> [picture.ppm]: which program starts, and what it shows.
static std::vector<uint8_t> dosFrame(std::initializer_list<int> down, int fingers = 0, int16_t x = 0, int16_t y = 0) {
	std::vector<uint8_t> q(4 + 4 + 13 + 5, 0);
	q[0] = Frame;
	for (int k : down) q[8 + (k >> 3)] |= 1 << (k & 7);
	q[21] = (uint8_t)fingers;
	memcpy(&q[22], &x, 2);
	memcpy(&q[24], &y, 2);
	return ask(q);
}
static std::vector<uint8_t> dosRun(int n, std::initializer_list<int> down = {}) { std::vector<uint8_t> r; for (int i = 0; i < n; i++) r = dosFrame(down); return r; }
static bool dosOpen(const char* zip, const char* title, bool menu = false) {
	give({zip});
	std::vector<uint8_t> q{Open, Dos, 0, 0, 'V', 'D', 'O', 'S', menu, 0, 0, 0};
	q.insert(q.end(), title, title + strlen(title));
	return ask(q)[0] == 0;
}
static const char* dosStarted() { const char* (*f)() = nullptr; find(f, "vuvo_started"); return f(); }
static int dos(int argc, char** argv) {
	if (strcmp(argv[2], "own") && strcmp(argv[2], "pace")) {
		if (!dosOpen(argv[2], argv[3])) { printf("not opened\n"); return 1; }
		auto t = std::chrono::steady_clock::now();
		int n = 0;
		while (n < 600 && !core.running()) { dosRun(1); n++; }
		auto r = dosRun(120);
		printf("%s\t%s after %d, %ux%u, %.2f ms a frame\n", *dosStarted() ? dosStarted() : "-", core.running() ? "runs" : "menu", n, get32(&r[4]), get32(&r[8]),
			std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - t).count() / (n + 120));
		if (argc > 4) write(r, argv[4]);
		unload();
		return 0;
	}
	if (!strcmp(argv[2], "pace")) {
		using Clock = std::chrono::steady_clock;
		if (!dosOpen(argv[3], "Busy")) { printf("not opened\n"); return 1; }
		const uint32_t colours[16] = {0, 0xa80000, 0xa800, 0xa8a800, 0xa8, 0xa800a8, 0x50a8, 0xa8a8a8, 0x505050, 0xf85050, 0x50f850, 0xf8f850, 0x5050f8, 0xf850f8, 0x50f8f8, 0xf8f8f8};
		auto rounds = [&](const std::vector<uint8_t>& r) {
			uint32_t n = 0;
			for (int i = 0; i < 8; i++) for (uint32_t k = 0; k < 16; k++) if (at(r, i, 0) == colours[k]) n |= k << i * 4;
			return n;
		};
		auto due = Clock::now();
		uint32_t before = 0;
		for (int part = 0; part < 8; part++) {
			const auto began = Clock::now();
			int n = 0, late = 0;
			double longest = 0;
			std::vector<uint8_t> r;
			for (; Clock::now() - began < std::chrono::seconds(5); n++) {
				due += std::chrono::duration_cast<Clock::duration>(std::chrono::duration<double>(1 / fps));
				std::this_thread::sleep_until(due);
				const auto t = Clock::now();
				r = dosRun(1);
				const double ms = std::chrono::duration<double, std::milli>(Clock::now() - t).count();
				longest = std::max(longest, ms);
				if (Clock::now() > due + std::chrono::duration<double>(1 / fps)) late++;
				if (Clock::now() > due + std::chrono::milliseconds(100)) due = Clock::now();
			}
			const double seconds = std::chrono::duration<double>(Clock::now() - began).count();
			const uint32_t now = rounds(r);
			printf("%2.0f s: %.1f of %.1f pictures a second, late %d, longest wait %.1f ms, %.0f thousand cycles/ms\n", (part + 1) * 5.0, n / seconds, fps, late, longest, (now - before) * 163.0 / seconds / 1000);
			before = now;
		}
		unload();
		return 0;
	}
	const uint32_t blue = 0xa80000, green = 0x00a800, white = 0xf8f8f8;
	const int space = 52, up = 56, s = 28, esc = 48;
	auto tap = [](int key) { dosRun(4, {key}); return dosRun(8); };
	check(dosOpen(argv[3], "Vuvo"), "opens");
	auto r = dosRun(200);
	printf("%s, %ux%u, %.2f fps, sound %u\n", dosStarted(), get32(&r[4]), get32(&r[8]), fps, (unsigned)hz);
	check(core.running() && at(r, 100, 100) == blue, "the game starts by itself");
	r = tap(space);
	check(at(r, 100, 100) == green, "a key reaches it");
	tap(s);
	auto saved = ask({Save, 0, 0, 0});  // at once, before DOSBox would have written the file
	check(saved[0] == 0 && get32(&saved[4]) > 8 && get32(&saved[8]) > 8, "saved");
	auto t = std::chrono::steady_clock::now();
	for (int i = 0; i < 5; i++) ask({Save, 0, 0, 0});
	printf("state %u, files %u, %.1f ms to save\n", get32(&saved[4]), get32(&saved[8]), std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - t).count() / 5);
	// The same taken beside the running game: what the game does meanwhile is not in it.
	t = std::chrono::steady_clock::now();
	check(ask({Save, 1, 0, 0})[0] == 0, "a save begins beside the game");
	printf("%.1f ms to begin it\n", std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - t).count());
	r = tap(up);
	check(at(r, 100, 100) != green, "the colour moves on");
	saved = ask({Save, 2, 0, 0});
	check(saved[0] == 0 && get32(&saved[4]) > 8 && get32(&saved[8]) > 8, "and is handed over");
	std::vector<uint8_t> back{Load, 0, 0, 0};
	back.insert(back.end(), &saved[4], &saved[8]);
	back.insert(back.end(), saved.begin() + 12, saved.end());
	t = std::chrono::steady_clock::now();
	check(ask(back)[0] == 0, "loads");
	printf("%.0f ms to load\n", std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - t).count());
	r = dosRun(20);
	check(at(r, 100, 100) == green, "where it was");
	r = dosRun(10);
	// A finger that touches for a moment is a click.
	bool block = false;
	for (int i = 0; i < 60; i++) { r = dosFrame({}, i >= 10 && i < 14, 100, 100); block |= at(r, 4, 4) == white; }
	check(block, "a tap clicks");
	check(ask({Reset, 0, 0, 0})[0] == 0, "reset");
	r = dosRun(200);
	check(at(r, 100, 100) == green, "what it wrote is read after a reset");
	tap(esc);
	r = dosRun(60);
	check(!core.running(), "back in DOS");
	saved = ask({Save, 0, 0, 0});
	check(saved[0] == 0 && get32(&saved[4]) == 8, "no state without a program");
	back.resize(4);
	back.insert(back.end(), &saved[4], &saved[8]);
	back.insert(back.end(), saved.begin() + 12, saved.end());
	check(ask(back)[0] == 0, "its files alone load");
	r = dosRun(200);
	check(at(r, 100, 100) == green, "and the game starts with them");
	check(ask({Reset, 1, 0, 0})[0] == 0, "reset with the list");
	r = dosRun(120);
	check(!core.running() && at(r, 100, 100) != green, "the list of programs");
	if (argc > 4) write(r, argv[4]);
	for (int i = 0; i < 30; i++) { dosOpen(argv[3], "Vuvo"); dosRun(i % 7); if (i % 2) ask({Save, 1, 0, 0}); }
	check(true, "opened and closed 30 times");
	unload();
	printf(bad ? "FAILED %d\n" : "PASSED\n", bad);
	return bad;
}

// probe <4|5|6> <input block> [game.zip [font.sf2 | control.rom pcm.rom]]
// Only for synthetic fixtures. Never prints file names or game text.
static int probe(int argc, char** argv) {
	const int id = atoi(argv[2]);
	if (argc == 5) give({argv[4]});
	if (argc == 6) give({argv[4],argv[5]});
	if (argc == 7) give({argv[4],argv[5],argv[6]});
	if (argc == 9) give({argv[4],argv[5],argv[6],argv[7],argv[8]});
	std::vector<uint8_t> q{Open,(uint8_t)id,0,0};
	FILE* f = fopen(argv[3],"rb");
	if (!f) return 2;
	for (int c; (c = fgetc(f)) != EOF;) q.push_back((uint8_t)c);
	fclose(f);
	auto boot = std::chrono::steady_clock::now();
	if (ask(q)[0]) return 3;
	auto opened = std::chrono::steady_clock::now();
	auto run = [&]() { return id == Dos ? dosFrame({}) : frame(0); };
	for (int i=0; i<(id == Dos ? 130 : 300); i++) run();
	auto start = std::chrono::steady_clock::now();
	printf("open=%.1fms warm=%.1fms ", std::chrono::duration<double,std::milli>(opened-boot).count(),
		std::chrono::duration<double,std::milli>(start-opened).count());
	double peak = 0;
	std::vector<uint8_t> r;
	for (int i=0; i<180; i++) {
		r = run();
		if (r[0]) return 4;
		peak = std::max(peak,loudness(r));
	}
	double ms = std::chrono::duration<double,std::milli>(std::chrono::steady_clock::now()-start).count();
	if (getenv("TEST_PICTURE")) write(r,getenv("TEST_PICTURE"));
	printf("%ux%u ratio=%u signal=%.2f rate=%.1f fps speed=%.2fx pixel=%06x ",get32(&r[4]),get32(&r[8]),r[2]+256*r[3],
		peak,180000/ms,180000/ms/fps,at(r,0,0));
	fflush(stdout);
	auto saved = ask({Save,0,0,0});
	if (saved[0] || saved.size()<12) return 5;
	std::vector<uint8_t> back{Load,0,0,0};
	back.insert(back.end(),&saved[4],&saved[8]);
	back.insert(back.end(),saved.begin()+12,saved.end());
	if (ask(back)[0]) return 6;
	peak = 0;
	for (int i=0; i<40; i++) peak = std::max(peak,loudness(run()));
	printf("restore=%.2f\n",peak);
	unload();
	return 0;
}

int main(int argc, char** argv) {
	if (argc >= 4 && !strcmp(argv[1],"probe")) return probe(argc,argv);
	if (argc > 3 && !strcmp(argv[1], "dos")) return dos(argc, argv);
	if (argc > 3 && !strcmp(argv[1], "apple") && (!strcmp(argv[2], "own") || !strcmp(argv[2], "ask"))) return apple(argc, argv);
	if (argc > 3 && (!strcmp(argv[1], "msx") || !strcmp(argv[1], "apple"))) return msx(argc, argv);
	if (argc > 1 && !strcmp(argv[1], "disc")) return play(argc > 2 ? argv[2] : nullptr);
	if (argc < 4) return 2;
	std::vector<uint8_t> open{Open, (uint8_t)atoi(argv[1]), (uint8_t)atoi(argv[2]), 0};
	FILE* f = fopen(argv[3], "rb");
	if (!f) return 2;
	for (int c; (c = fgetc(f)) != EOF;) open.push_back((uint8_t)c);
	fclose(f);
	check(frame(0)[0] == 1, "no game: refused");
	auto o = ask(open);
	check(o[0] == 0 && o.size() == 16, "opens");
	if (o[0]) return 1;
	printf("state %u battery %u rate %u\n", get32(&o[4]), get32(&o[8]), get32(&o[12]));
	std::vector<uint8_t> r;
	size_t pairs = 0;
	for (int i = 0; i < 220; i++) frame(0);  // an MSX starts at 50 pictures a second
	auto t = std::chrono::steady_clock::now();
	for (int i = 0; i < 300; i++) { r = frame(i % 40 < 20 ? 16 : 1); if (r[0]) break; pairs += get32(&r[12]); }
	double ms = std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - t).count() / 300;
	double rate; memcpy(&rate, &r[20], 8);
	uint16_t shape; memcpy(&shape, &r[2], 2);
	printf("%ux%u aspect %.3f fps %.3f sound %.1f a frame (%.0f expected), %.2f ms a frame\n", get32(&r[4]), get32(&r[8]), shape / 10000.0, rate, pairs / 300.0, get32(&o[12]) / rate, ms);
	check(r[0] == 0 && std::fabs(pairs / 300.0 - get32(&o[12]) / rate) < 3, "sound matches the frame rate");
	auto saved = ask({Save, 0, 0, 0});
	check(saved[0] == 0, "saves");
	std::vector<std::vector<uint8_t>> after;
	for (int i = 0; i < 120; i++) after.push_back(frame(i % 30 < 10 ? 32 : 2));
	if (argc > 4) write(after.back(), argv[4]);
	// A new core, as the app opens a saved game.
	std::vector<uint8_t> load{Load, 0, 0, 0};
	uint32_t s = get32(&saved[4]);
	load.insert(load.end(), &saved[4], &saved[8]);
	load.insert(load.end(), saved.begin() + 12, saved.end());
	check(ask(open)[0] == 0, "opens again");
	check(ask(load)[0] == 0, "loads");
	int wrong = 0;
	double before = 0, now = 0;
	// The first picture after a load may still hold lines of the one before it (BlastEm).
	for (int i = 0; i < 120; i++) { auto x = frame(i % 30 < 10 ? 32 : 2); wrong += i > 0 && !samePicture(x, after[i]); before += loudness(after[i]); now += loudness(x); }
	printf("after loading: %d of 119 pictures differ, sound level %.1f, was %.1f\n", wrong, now / 120, before / 120);
	check(wrong == 0, "the game goes on the same after loading");
	// BlastEm keeps its sound filters out of the state, so the sound is compared by level.
	check(std::fabs(now - before) <= before * 0.05 + 120, "the sound goes on the same after loading");
	auto again = ask({Save, 0, 0, 0});
	check(again[0] == 0 && get32(&again[4]) == s, "saves after loading, same size");
	check(ask({Reset, 0, 0, 0})[0] == 0 && frame(0)[0] == 0, "resets");
	auto cut = load; cut.resize(20);
	check(ask(cut)[0] == 1, "a cut save is refused");
	for (int i = 0; i < 20; i++) if (ask(open)[0] || frame(0)[0]) { check(false, "opens 20 times"); break; }
	unload();
	check(ask({1, 9, 0, 0})[0] == 1, "an unknown core is refused");
	printf("%s\n", bad ? "FAILED" : "PASSED");
	return bad != 0;
}
