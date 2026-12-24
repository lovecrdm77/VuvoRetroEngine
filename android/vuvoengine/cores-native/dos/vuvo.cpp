// VuvoRetro Engine: DOSBox Pure, unchanged, with its files replaced (GPL-2.0-or-later).
// - the game is an open file handed over by the app, read in place and never written
// - the ZIP with what the game wrote lives in memory (vuvo_saves_*)
// - the program to start is guessed from the names in the game; when there is doubt, or the player
//   asks for it, DOSBox Pure's own start menu lists the programs. Its choice is kept with the saves.
#include <stdio.h>
#include <sys/stat.h>
#include <unistd.h>
#include <algorithm>
#include <map>
#include <mutex>
#include <string>
#include <vector>
#include "include/dosbox.h"
#include "include/pic.h"
#include "src/dos/drives.h"

FILE* vuvo_open(const char* path, const char* mode);
Bit16u vuvo_read_file(DOS_Drive* drive, const char* path, Bit8u* out, Bit16u n);
int vuvo_stat(const char* path, struct stat* info);
#define stat(path, info) vuvo_stat(path, info)
#define fopen vuvo_open
#define DriveReadFileBytes vuvo_read_file
#include "dosbox_pure_libretro.cpp"
#undef fopen
#undef stat
#undef DriveReadFileBytes

namespace {
typedef std::vector<uint8_t> Bytes;
std::mutex lock;  // the game writes on DOSBox's own thread
std::map<std::string, Bytes> saves;
int gameFile = -1;
int64_t gameSize = 0;
std::string title, started;
bool menu = false;
PIC_EventHandler late = nullptr;
Bitu lateValue = 0;

struct Source { int fd; int64_t size; };
Source midi[3];
struct Open { Source source = {gameFile,gameSize}; int64_t at = 0; bool save = false, writes = false; long cut = -1; std::string name; Bytes data; };
Open* writing = nullptr;

int readOpen(void* p, char* out, int n) {
	Open& f = *(Open*)p;
	if (f.save) {
		int64_t left = (int64_t)f.data.size() - f.at;
		if (left <= 0) return 0;
		if (n > left) n = (int)left;
		memcpy(out, &f.data[f.at], n);
	} else {
		do n = (int)pread64(f.source.fd, out, n, f.at); while (n < 0 && errno == EINTR);
		if (n < 0) return -1;
	}
	f.at += n;
	return n;
}
int writeOpen(void* p, const char* in, int n) {
	Open& f = *(Open*)p;
	if (!f.writes) return -1;
	if ((int64_t)f.data.size() < f.at + n) f.data.resize(f.at + n);
	memcpy(&f.data[f.at], in, n);
	f.at += n;
	return n;
}
fpos64_t seekOpen(void* p, fpos64_t to, int from) {
	Open& f = *(Open*)p;
	to += from == SEEK_CUR ? f.at : from == SEEK_END ? (f.save ? (int64_t)f.data.size() : f.source.size) : 0;
	return to < 0 ? -1 : (f.at = to);
}
int closeOpen(void* p) {
	Open* f = (Open*)p;
	if (f->writes) {
		if (f->cut >= 0 && (size_t)f->cut < f->data.size()) f->data.resize(f->cut);
		std::lock_guard<std::mutex> hold(lock);
		saves[f->name].swap(f->data);
		late = nullptr;
		if (writing == f) writing = nullptr;
	}
	delete f;
	return 0;
}

bool one(const std::string& name, const char* list) {  // list: " setup install "
	return strstr(list, (" " + name + " ").c_str()) != nullptr;
}
size_t alike(const std::string& a, const std::string& b) {
	size_t n = 0;
	while (n < a.size() && n < b.size() && a[n] == b[n]) n++;
	return n;
}
struct Program { std::string path; int score; };
struct Look { std::vector<Program> found; std::string joined; std::vector<std::string> words; };

// Every program of the game and how much it looks like the game itself.
void program(const char* path, bool dir, Bit32u size, Bit16u, Bit16u, Bit8u, Bitu data) {
	Look& look = *(Look*)data;
	const char* dot = strrchr(path, '.');
	if (dir || !dot || (strcasecmp(dot, ".EXE") && strcasecmp(dot, ".COM") && strcasecmp(dot, ".BAT"))) return;
	std::string low(path), name, folder;
	for (auto& c : low) if (c >= 'A' && c <= 'Z') c += 32;
	size_t slash = low.rfind('\\'), end = low.rfind('.');
	name = low.substr(slash == std::string::npos ? 0 : slash + 1, end - (slash == std::string::npos ? 0 : slash + 1));
	if (slash != std::string::npos) {
		size_t before = low.rfind('\\', slash ? slash - 1 : 0);
		folder = before == std::string::npos || before >= slash ? low.substr(0, slash) : low.substr(before + 1, slash - before - 1);
	}
	const bool bat = low.compare(end, 4, ".bat") == 0;
	int score = 0;
	// Tools, set-up programs and what came with a copy of the game.
	if (one(name, " setup setsound sndsetup soundset setsnd sound snd sblaster config cfg conf configur install inst instal uninst uninstal deinstal "
			"readme read order catalog help info manual hint hints register dos4gw dos32a cwsdpmi pmode pmodew rtm dpmi16bi dpmiload 32rtm "
			"pkunzip pkzip unzip zip arj lha lharc rar unrar univbe uvconfig vesa mouse ctmouse loadfix ipxsetup sersetup modem network netsetup "
			"edit editor mapedit leveledt choice more list view show print sysinfo test detect drivers midi copy format xcopy diskcopy command "
			"crack patch trainer cheat loader intro trn ansi bbs fileid file_id vendor dealer update readme1 lfnfor exist dosbox ultramid ") ||
		name.find("setup") != std::string::npos || name.find("instal") != std::string::npos || name.find("uninst") != std::string::npos) score -= 100;
	if (one(name, " start go play run game main autorun begin launch startup ")) score += bat ? 26 : 18;
	int match = 0;
	const size_t whole = alike(name, look.joined);
	if (whole >= 3) match = whole == name.size() ? 34 : 14 + (int)whole;
	for (auto& w : look.words) {
		const size_t n = alike(name, w);
		if (n >= 3) match = std::max(match, n == w.size() || n == name.size() ? 26 : 10 + (int)n * 2);
	}
	// The letters of the name in the order they have in the title: "ck4" of "Commander Keen 4".
	if (!match && name.size() >= 2 && !look.joined.empty() && name[0] == look.joined[0]) {
		size_t n = 0;
		for (char c : look.joined) if (n < name.size() && name[n] == c) n++;
		if (n == name.size()) match = 10 + (int)std::min<size_t>(n, 6) * 2;
	}
	score += match;
	if (!folder.empty() && alike(name, folder) >= 3) score += alike(name, folder) == std::min(name.size(), folder.size()) ? 22 : 14;
	for (char c : low) if (c == '\\') score -= 8;
	if (bat) score += 2;
	else {
		for (Bit32u v = size >> 13; v && v < 1u << 8; v >>= 1) score++;
		// A Windows program only says that it needs Windows.
		Bit8u head[0x1000];
		const Bit16u n = DriveReadFileBytes(Drives['C' - 'A'], path, head, sizeof(head));
		if (n >= 0x40 && head[0] == 'M' && head[1] == 'Z') {
			const unsigned at = head[0x3c] | head[0x3d] << 8 | head[0x3e] << 16 | (unsigned)head[0x3f] << 24;
			if (at <= n - 2u && ((head[at] == 'P' && head[at + 1] == 'E') || (head[at] == 'N' && head[at + 1] == 'E'))) score -= 100;
		}
	}
	look.found.push_back({path, score});
}

// "" = the player chooses.
std::string guess() {
	Look look;
	std::string word;
	for (char c : title + " ") {
		if (c >= 'A' && c <= 'Z') c += 32;
		if ((c >= 'a' && c <= 'z') || (c >= '0' && c <= '9')) { word += c; continue; }
		if (c == '(' || c == '[') { if (!look.joined.empty() || !word.empty()) { look.joined += word; if (word.size() > 2) look.words.push_back(word); word.clear(); break; } }
		if (word.size() > 2 && word != "the" && word != "and") look.words.push_back(word);
		if (word != "the") look.joined += word;
		word.clear();
	}
	DriveFileIterator(Drives['C' - 'A'], program, (Bitu)&look);
	auto& found = look.found;
	if (found.empty()) return "";
	std::stable_sort(found.begin(), found.end(), [](const Program& a, const Program& b) { return a.score > b.score; });
	if (found[0].score < 0) return "";
	if (found.size() == 1 || found[0].score - found[1].score >= 8) return found[0].path;
	// "GAME.BAT" beside "GAME.EXE": the first was written to start the second as it should be.
	const auto bare = [](const Program& p) { return p.path.substr(0, p.path.rfind('.')); };
	const bool third = found.size() > 2 && found[0].score - found[2].score < 8;
	if (!third && bare(found[0]) == bare(found[1])) return found[0].path.find(".BAT") != std::string::npos ? found[0].path : found[1].path.find(".BAT") != std::string::npos ? found[1].path : found[0].path;
	return "";
}
}  // namespace

// FindAndOpenDosFile checks the path before opening it. Its virtual files have no directory entry.
static int instrument(const char* path) {
	const char* base = strrchr(path, '/');
	base = base ? base+1 : path;
	return !strcasecmp(base,"vuvo.sf2") ? 0 : !strcasecmp(base,"MT32_CONTROL.ROM") ? 1 : !strcasecmp(base,"MT32_PCM.ROM") ? 2 : -1;
}
int vuvo_stat(const char* path, struct stat* info) {
	int i = instrument(path);
	return i < 0 ? stat(path,info) : fstat(midi[i].fd,info);
}

FILE* vuvo_open(const char* path, const char* mode) {
	const size_t n = strlen(path);
	const bool writes = mode[0] == 'w' || strchr(mode, '+');
	auto f = new Open;
	int index = instrument(path);
	if (index >= 0) {
		f->source = midi[index];
		if (writes || f->source.fd < 0) { delete f; return nullptr; }
	} else if (n > 4 && (!strcasecmp(path + n - 4, ".sav") || (n > 9 && !strcasecmp(path + n - 9, ".pure.zip")))) {
		const char* name = strrchr(path, '/');
		f->save = true;
		f->writes = writes;
		f->name = name ? name + 1 : path;
		std::lock_guard<std::mutex> hold(lock);
		auto at = saves.find(f->name);
		if (mode[0] != 'w' && at == saves.end()) { delete f; return nullptr; }
		if (mode[0] != 'w') f->data = at->second;
	} else if (writes || gameFile < 0 || !strstr(path, "/vuvo.game/")) { delete f; return nullptr; }
	FILE* file = funopen64(f, readOpen, writeOpen, seekOpen, closeOpen);
	if (!file) { delete f; return nullptr; }
	if (f->writes) writing = f;
	setvbuf(file, nullptr, _IOFBF, 65536);
	return file;
}
extern "C" int vuvo_truncate(long size) {
	if (!writing) return -1;
	writing->cut = size;
	return 0;
}
void vuvo_later(PIC_EventHandler handler, float delay, Bitu value) {
	late = handler;
	lateValue = value;
	PIC_AddEvent(handler, delay, value);
}
void vuvo_not_later(PIC_EventHandler handler, Bitu value) {
	if (late == handler && lateValue == value) late = nullptr;
	PIC_RemoveSpecificEvents(handler, value);
}
Bit16u vuvo_read_file(DOS_Drive* drive, const char* path, Bit8u* out, Bit16u n) {
	if (strcmp(path, "AUTOBOOT.DBP")) return DriveReadFileBytes(drive, path, out, n);
	started.clear();
	if (menu) { menu = false; return 0; }
	const Bit16u kept = DriveReadFileBytes(drive, path, out, n);
	if (kept) { started.assign((char*)out, kept); return kept; }
	if (!patchDrive::dos_yml.empty()) return 0;  // the game says it itself
	started = guess();
	if (started.empty() || started.size() + 4 > n) return 0;
	return (Bit16u)sprintf((char*)out, "C:\\%s", started.c_str());
}

#define OUT extern "C" __attribute__((visibility("default")))
// Before retro_load_game: the open file of the game and its title.
OUT void vuvo_midi(unsigned i, int fd, int64_t size) { if (i < 3) midi[i] = {fd,size}; }
OUT void vuvo_game(int file, int64_t size, const char* name) { gameFile = file; gameSize = size; title = name; }
// The game that is opened next starts with the list of programs.
OUT void vuvo_menu() { menu = true; }
// The running game ends and the list of programs comes.
OUT void vuvo_list() { DBP_ForceReset(true); }
OUT const char* vuvo_started() { return started.c_str(); }
// A state can be saved and loaded only while a program runs.
OUT bool vuvo_running() {
	// The player's choice in the start menu is kept (DOSBox Pure asks for an extra step).
	if (!dbp_had_game_running) DBP_Run::autoboot.use = true;
	return dbp_game_running;
}
// What the game wrote: "VDSV", number of files, and for each the lengths of its name and bytes and both.
// The size and the bytes are of one moment: the game may write again in between.
static Bytes taken;
OUT size_t vuvo_saves_size() {
	if (late && dbp_state == DBPSTATE_RUNNING) {
		DBP_ThreadControl(TCM_PAUSE_FRAME);
		if (late) late(lateValue);
		DBP_ThreadControl(TCM_RESUME_FRAME);
	}
	std::lock_guard<std::mutex> hold(lock);
	size_t n = 8;
	for (auto& s : saves) n += 8 + s.first.size() + s.second.size();
	taken.assign(saves.empty() ? 0 : n, 0);
	if (saves.empty()) return 0;
	uint8_t* out = taken.data();
	auto put = [&](const void* from, size_t n) { memcpy(out, from, n); out += n; };
	uint32_t count = (uint32_t)saves.size();
	put("VDSV", 4);
	put(&count, 4);
	for (auto& s : saves) {
		uint32_t n[2] = {(uint32_t)s.first.size(), (uint32_t)s.second.size()};
		put(n, 8);
		put(s.first.data(), n[0]);
		put(s.second.data(), n[1]);
	}
	return taken.size();
}
OUT void vuvo_saves_get(void* to) {
	if (!taken.empty()) memcpy(to, taken.data(), taken.size());
	Bytes().swap(taken);
}
// Before retro_load_game.
OUT void vuvo_saves_set(const void* from, size_t size) {
	std::lock_guard<std::mutex> hold(lock);
	saves.clear();
	auto in = (const uint8_t*)from, end = in + size;
	if (size < 8 || memcmp(in, "VDSV", 4)) return;
	uint32_t count;
	memcpy(&count, in + 4, 4);
	in += 8;
	while (count-- && end - in >= 8) {
		uint32_t n[2];
		memcpy(n, in, 8);
		in += 8;
		if ((uint64_t)n[0] + n[1] > (uint64_t)(end - in)) return;
		saves[std::string((const char*)in, n[0])] = Bytes(in + n[0], in + n[0] + n[1]);
		in += (size_t)n[0] + n[1];
	}
}
