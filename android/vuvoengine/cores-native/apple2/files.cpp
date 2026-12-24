// VuvoRetro Engine: what AppleWin takes for files is memory here: disks, states, nothing else.
// Copyright (C) 2026 GNSOFTECH. GPL-3.0-or-later.
//
// The game comes as "VAP2", machine, count, sound, 0, then for each file: role, kind, 0, 0, size (u32), bytes,
// up to 4 rounded. Kind: what the disk's name ended with (KINDS).
#include "fileapi.h"
#include "media.h"
#include <algorithm>
#include <cstdio>
#include <cstdlib>
#include <cstring>

static const char* const KINDS[] = {"dsk", "do", "po", "nib", "woz", "2mg"};
enum { PAGE = 256, BLANK = 35 * 16 * 256 };
static std::vector<Part> parts;
static int machine, soundCard;
int partsSound() { return soundCard; }
namespace {
struct Image { const uint8_t* came; size_t size; std::vector<uint8_t> now; int kind; };
std::vector<Image> disks;
struct Open : CHANDLE { Image* image; size_t at = 0; bool writes; Open(Image* i, bool w) : image(i), writes(w) {} };
}

int partsMachine() { return machine; }
const Part* partOf(int role, int nth) {
	for (auto& p : parts) if (p.role == role && !nth--) return &p;
	return nullptr;
}
bool partsTake(const void* all, size_t n) {
	const uint8_t* a = (const uint8_t*)all;
	parts.clear();
	if (n < 8 || memcmp(a, "VAP2", 4)) return false;
	machine = a[4];
	if (a[6] > 3) return false;
	soundCard = a[6];
	int count = a[5];
	for (a += 8, n -= 8; count--;) {
		uint32_t size;
		if (n < 8) return false;
		memcpy(&size, a + 4, 4);
		if (size > n - 8) return false;
		parts.push_back({a[0], a[1], a + 8, size});
		const size_t step = std::min<size_t>(8 + ((size_t)size + 3 & ~(size_t)3), n);
		a += step;
		n -= step;
	}
	return true;
}

int disksOpen() {
	static const std::vector<uint8_t> blank(BLANK, 0);
	disks.clear();
	for (int i = 0; const Part* p = partOf(PartDisk, i); i++)
		disks.push_back({p->data, p->size, {p->data, p->data + p->size}, p->kind < 6 ? p->kind : 0});
	if (disks.empty()) return 0;
	disks.push_back({blank.data(), blank.size(), blank, 0});
	return (int)disks.size();
}
int disksCount() { return (int)disks.size(); }
std::string diskName(int i) { return "/" + std::to_string(i + 1) + "." + KINDS[disks[i].kind]; }
int diskIndex(const std::string& name) {
	for (int i = 0; i < (int)disks.size(); i++) if (diskName(i) == name) return i;
	return -1;
}
static Image* find(const char* name) { const int i = diskIndex(name); return i < 0 ? nullptr : &disks[i]; }

// "VAS1", then records: 0x80000000 + disk and its size if that changed, or disk << 24 + page and the page.
template <class F> static void records(F put) {
	uint8_t page[PAGE];
	for (uint32_t d = 0; d < disks.size(); d++) {
		const Image& i = disks[d];
		if (i.now.size() != i.size) { const uint32_t size = (uint32_t)i.now.size(); put(0x80000000u | d, &size, 4); }
		for (size_t at = 0; at < i.now.size(); at += PAGE) {
			const size_t n = std::min<size_t>(PAGE, i.now.size() - at);
			if (at + n <= i.size && !memcmp(&i.now[at], i.came + at, n)) continue;
			memset(page, 0, PAGE);
			memcpy(page, &i.now[at], n);
			put(d << 24 | (uint32_t)(at / PAGE), page, PAGE);
		}
	}
}
size_t savesSize() {
	size_t n = 0;
	records([&](uint32_t, const void*, size_t size) { n += 4 + size; });
	return n ? n + 4 : 0;
}
void savesGet(uint8_t* out) {
	if (!savesSize()) return;
	memcpy(out, "VAS1", 4);
	out += 4;
	records([&](uint32_t id, const void* from, size_t size) { memcpy(out, &id, 4); memcpy(out + 4, from, size); out += 4 + size; });
}
void savesSet(const uint8_t* in, size_t n) {
	for (auto& i : disks) i.now.assign(i.came, i.came + i.size);
	if (n < 4 || memcmp(in, "VAS1", 4)) return;
	for (in += 4, n -= 4; n >= 8;) {
		uint32_t id, size;
		memcpy(&id, in, 4);
		if (id & 0x80000000u) {
			memcpy(&size, in + 4, 4);
			if ((id & 0xff) < disks.size() && size <= 8 << 20) disks[id & 0xff].now.resize(size);
			in += 8;
			n -= 8;
			continue;
		}
		if (n < 4 + PAGE) return;
		const size_t d = id >> 24, at = (size_t)(id & 0xffffff) * PAGE;
		if (d < disks.size() && at < disks[d].now.size()) memcpy(&disks[d].now[at], in + 4, std::min<size_t>(PAGE, disks[d].now.size() - at));
		in += 4 + PAGE;
		n -= 4 + PAGE;
	}
}

// fileapi.h, as far as AppleWin's disks need it.
HANDLE CreateFile(LPCTSTR name, DWORD access, DWORD, LPSECURITY_ATTRIBUTES, DWORD how, DWORD, HANDLE) {
	Image* i = how == OPEN_EXISTING ? find(name) : nullptr;
	return i ? new Open(i, access & GENERIC_WRITE) : INVALID_HANDLE_VALUE;
}
DWORD SetFilePointer(HANDLE h, LONG to, PLONG, DWORD from) {
	Open& f = *(Open*)h;
	f.at = (from == FILE_BEGIN ? 0 : from == FILE_END ? f.image->now.size() : f.at) + to;
	return (DWORD)f.at;
}
BOOL ReadFile(HANDLE h, LPVOID out, DWORD n, LPDWORD done, LPOVERLAPPED) {
	Open& f = *(Open*)h;
	const size_t left = f.at < f.image->now.size() ? f.image->now.size() - f.at : 0, got = std::min<size_t>(n, left);
	if (got) memcpy(out, &f.image->now[f.at], got);
	f.at += got;
	*done = (DWORD)got;
	return got == n;
}
BOOL WriteFile(HANDLE h, LPCVOID from, DWORD n, LPDWORD done, LPOVERLAPPED) {
	Open& f = *(Open*)h;
	*done = 0;
	if (!f.writes || f.at + n > 8 << 20) return FALSE;
	if (f.image->now.size() < f.at + n) f.image->now.resize(f.at + n);
	memcpy(&f.image->now[f.at], from, n);
	f.at += n;
	*done = n;
	return TRUE;
}
DWORD GetFileSize(HANDLE h, LPDWORD) { return (DWORD)((Open*)h)->image->now.size(); }
DWORD GetFileAttributes(const char* name) { return find(name) ? FILE_ATTRIBUTE_NORMAL : INVALID_FILE_ATTRIBUTES; }
DWORD GetFullPathName(const char* name, DWORD room, char* out, char**) {
	const size_t n = strlen(name);
	if (n >= room) { *out = 0; return 0; }
	memcpy(out, name, n + 1);
	return (DWORD)n;
}
DWORD GetCurrentDirectory(DWORD, char* out) { strcpy(out, "/"); return 1; }
BOOL DeleteFile(LPCTSTR) { return FALSE; }
BOOL GetOpenFileName(LPOPENFILENAME) { return FALSE; }
BOOL GetSaveFileName(LPOPENFILENAME) { return FALSE; }

// YamlHelper.cpp's fopen and fclose (see build.sh).
std::string stateText;
static char* written;
static size_t length;
FILE* stateOpen(const char*, const char* mode) {
	return mode[0] == 'r' ? fmemopen(&stateText[0], stateText.size(), "r") : open_memstream(&written, &length);
}
int stateClose(FILE* f) {
	const int r = fclose(f);
	if (written) { stateText.assign(written, length); free(written); written = nullptr; }
	return r;
}
