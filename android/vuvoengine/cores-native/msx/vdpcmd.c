/* VuvoRetro Engine: the command unit of the V9938 and V9958.
 * Copyright (C) 2026 GNSOFTECH. GPL-3.0-or-later.
 *
 * Written from the V9938 Technical Data Book (chapter 4, "Commands"): block copies and fills by byte
 * or by dot, lines, the border search and the transfers from and to the CPU. One step moves one byte
 * or one dot and takes as many clock ticks as its accesses to the video memory need; while a line
 * with sprites is shown the picture leaves the unit far fewer turns. */
#include "V9938.h"
#include "SaveState.h"
#include <stdlib.h>
#include <string.h>

enum { STOP = 0, POINT = 4, PSET, SRCH, LINE, LMMV, LMMM, LMCM, LMMC, HMMV, HMMM, YMMM, HMMC };
enum { CE = 0x01, BD = 0x10, TR = 0x80 };
enum { MAJ = 0x01, EQ = 0x02, DIX = 0x04, DIY = 0x08, MXS = 0x10, MXD = 0x20 };

typedef struct { int width, perByte, bits, line; } Shape;  /* dots a line, dots a byte, bits a dot, bytes a line */
static const Shape shapes[4] = {
	{256, 2, 4, 128},  /* SCREEN 5 */
	{512, 4, 2, 128},  /* SCREEN 6 */
	{512, 2, 4, 256},  /* SCREEN 7 */
	{256, 1, 8, 256},  /* SCREEN 8, 10-12 */
};

typedef struct {
	Int32 sx, sy, dx, dy, nx, ny, left, at, to, error;
	UInt32 time;
	UInt8 color, arg, cmd, status, waiting, shape, timing;
	UInt16 border;
} Run;

struct VdpCmdState {
	UInt8* vram;
	int size;
	Run r;
};
static VdpCmdState* only;

static int place(const VdpCmdState* c, int byteX, int y) {
	const Shape* s = &shapes[c->r.shape];
	int a = (y * s->line + byteX) & 0x1ffff;
	/* SCREEN 7 and up spread their bytes over two banks. */
	if (s->line == 256) a = a >> 1 | (a & 1) << 16;
	return a < c->size ? a : a & (c->size - 1);
}
static UInt8 get(const VdpCmdState* c, int byteX, int y, int extra) {
	return extra ? 0xff : c->vram[place(c, byteX, y)];  /* no extra memory here */
}
static void put(VdpCmdState* c, int byteX, int y, int extra, UInt8 v) {
	if (!extra) c->vram[place(c, byteX, y)] = v;
}
static UInt8 dot(const VdpCmdState* c, int x, int y, int extra) {
	const Shape* s = &shapes[c->r.shape];
	x &= s->width - 1;
	return get(c, x / s->perByte, y, extra) >> (s->perByte - 1 - x % s->perByte) * s->bits & ((1 << s->bits) - 1);
}
static void plot(VdpCmdState* c, int x, int y, UInt8 color) {
	const Shape* s = &shapes[c->r.shape];
	const int extra = c->r.arg & MXD, op = c->r.cmd & 15, mask = (1 << s->bits) - 1;
	int at, shift;
	UInt8 was, now;
	color &= mask;
	if ((op & 8) && !color) return;  /* the T operations leave what is there under colour 0 */
	x &= s->width - 1;
	at = x / s->perByte;
	shift = (s->perByte - 1 - x % s->perByte) * s->bits;
	was = get(c, at, y, extra);
	now = was >> shift & mask;
	switch (op & 7) {
	case 0: now = color; break;
	case 1: now &= color; break;
	case 2: now |= color; break;
	case 3: now ^= color; break;
	case 4: now = ~color & mask; break;
	default: return;
	}
	put(c, at, y, extra, (UInt8)((was & ~(mask << shift)) | now << shift));
}

/* Ticks from the end of one access to the next turn the picture leaves. */
static int turn(const Run* r) { return !(r->timing & 1) ? 4 : r->timing & 2 ? 8 : 22; }

static int stepX(const Run* r) { return r->arg & DIX ? -1 : 1; }
static int stepY(const Run* r) { return r->arg & DIY ? -1 : 1; }
static void done(Run* r) { r->status &= ~CE; r->cmd = 0; }

/* Dots (or bytes, unit = dots a byte) of a line that a block takes before the edge of the picture. */
static int reach(const Run* r, int x, int unit) {
	const int width = shapes[r->shape].width / unit;
	if (x >= shapes[r->shape].width) return 1;
	x /= unit;
	return r->arg & DIX ? x + 1 : width - x;
}
static int across(const Run* r, int unit, int from, int to) {
	int n = r->nx / unit, edge;
	if (!n) n = shapes[r->shape].width / unit;
	if (from && (edge = reach(r, r->sx, unit)) < n) n = edge;
	if (to && (edge = reach(r, r->dx, unit)) < n) n = edge;
	return n;
}
static void lineStart(Run* r) {
	const int unit = r->cmd >> 4 >= HMMV ? shapes[r->shape].perByte : 1;
	const int cmd = r->cmd >> 4;
	const int from = cmd == LMMM || cmd == LMCM || cmd == HMMM, to = cmd != LMCM;
	r->left = cmd == YMMM ? reach(r, r->dx, unit) : across(r, unit, from, to);
	r->at = r->sx / unit;
	r->to = r->dx / unit;
}
static int lineEnd(Run* r, int from, int to) {  /* 1 = that was the last line */
	if (from) r->sy = (r->sy + stepY(r)) & 1023;
	if (to) r->dy = (r->dy + stepY(r)) & 1023;
	r->ny = (r->ny - 1) & 1023;
	/* A block that leaves the top of the memory ends there. */
	if (!r->ny || ((r->arg & DIY) && ((from && r->sy == 1023) || (to && r->dy == 1023)))) { done(r); return 1; }
	lineStart(r);
	return 0;
}

static void start(VdpCmdState* c, UInt32 time) {
	Run* r = &c->r;
	r->status = (r->status & ~(BD | TR)) | CE;
	r->time = time;
	r->nx &= 1023;
	r->ny &= 1023;
	if (r->shape == 4) { done(r); return; }
	switch (r->cmd >> 4) {
	case HMMC: case LMMC:
		lineStart(r);
		r->status |= TR;
		break;
	case LMCM:
		lineStart(r);
		r->waiting = 1;  /* the first dot is fetched at once */
		break;
	case HMMV: case HMMM: case YMMM: case LMMV: case LMMM:
		lineStart(r);
		break;
	case LINE:
		r->left = r->nx;
		r->to = r->dx;
		r->error = ((r->nx - 1) & 1023) >> 1;
		break;
	case SRCH:
		r->at = r->sx;
		break;
	case POINT: case PSET:
		break;
	default:
		done(r);
	}
}

void vdpCmdExecute(VdpCmdState* c, UInt32 time) {
	Run* r = &c->r;
	const Shape* s;
	const int t = turn(r), dx = stepX(r);
	if (!(r->status & CE)) { r->time = time; return; }
	if (r->shape == 4) { done(r); return; }  /* no bitmap, no commands */
	s = &shapes[r->shape];
	while ((r->status & CE) && (Int32)(time - r->time) >= 0) {
		switch (r->cmd >> 4) {
		case HMMV:
			put(c, r->to, r->dy, r->arg & MXD, r->color);
			r->to += dx;
			r->time += 48 + t;
			if (!--r->left) { r->time += 56; lineEnd(r, 0, 1); }
			break;
		case HMMM:
			put(c, r->to, r->dy, r->arg & MXD, get(c, r->at, r->sy, r->arg & MXS));
			r->to += dx;
			r->at += dx;
			r->time += 88 + 2 * t;
			if (!--r->left) { r->time += 64; lineEnd(r, 1, 1); }
			break;
		case YMMM:
			put(c, r->to, r->dy, r->arg & MXD, get(c, r->to, r->sy, r->arg & MXD));
			r->to += dx;
			r->time += 64 + 2 * t;
			if (!--r->left) lineEnd(r, 1, 1);
			break;
		case LMMV:
			plot(c, r->to, r->dy, r->color);
			r->to += dx;
			r->time += 96 + 2 * t;
			if (!--r->left) { r->time += 64; lineEnd(r, 0, 1); }
			break;
		case LMMM:
			plot(c, r->to, r->dy, dot(c, r->at, r->sy, r->arg & MXS));
			r->to += dx;
			r->at += dx;
			r->time += 120 + 3 * t;
			if (!--r->left) { r->time += 64; lineEnd(r, 1, 1); }
			break;
		case HMMC: case LMMC:
			if (!r->waiting) { r->time = time; return; }  /* for the CPU */
			r->waiting = 0;
			if (r->cmd >> 4 == HMMC) put(c, r->to, r->dy, r->arg & MXD, r->color);
			else plot(c, r->to, r->dy, r->color);
			r->to += dx;
			r->time += 48 + t;
			r->status |= TR;
			if (!--r->left) lineEnd(r, 0, 1);
			break;
		case LMCM:
			if (!r->waiting) { r->time = time; return; }
			r->waiting = 0;
			if (!r->left) { if (lineEnd(r, 1, 0)) break; }
			r->color = dot(c, r->at, r->sy, r->arg & MXS);
			r->at += dx;
			r->left--;
			r->time += 48 + t;
			r->status |= TR;
			break;
		case LINE:
			plot(c, r->to, r->dy, r->color);
			r->time += 112 + 2 * t;
			if (r->arg & MAJ) r->dy = (r->dy + stepY(r)) & 1023;
			else r->to += dx;
			if (r->error < r->ny) {
				r->error += r->nx;
				if (r->arg & MAJ) r->to += dx;
				else r->dy = (r->dy + stepY(r)) & 1023;
				r->time += 32;
			}
			r->error = (r->error - r->ny) & 1023;
			if (!r->left-- || r->to < 0 || r->to >= s->width) done(r);
			break;
		case SRCH:
			r->time += 88 + t;
			if ((dot(c, r->at, r->sy, r->arg & MXS) == (r->color & ((1 << s->bits) - 1))) == !(r->arg & EQ)) {
				r->status |= BD;
				r->border = (UInt16)(0xfe00 | r->at);
				done(r);
			} else if ((r->at += dx) < 0 || r->at >= s->width) {
				r->border = (UInt16)(0xfe00 | (r->at & 511));
				done(r);
			}
			break;
		case PSET:
			plot(c, r->dx, r->dy, r->color);
			done(r);
			break;
		case POINT:
			r->color = dot(c, r->sx, r->sy, r->arg & MXS);
			done(r);
			break;
		default:
			done(r);
		}
	}
}

void vdpCmdWrite(VdpCmdState* c, UInt8 reg, UInt8 value, UInt32 time) {
	Run* r = &c->r;
	vdpCmdExecute(c, time);
	switch (reg) {
	case 0: r->sx = (r->sx & 0x100) | value; break;
	case 1: r->sx = (r->sx & 0xff) | (value & 1) << 8; break;
	case 2: r->sy = (r->sy & 0x300) | value; break;
	case 3: r->sy = (r->sy & 0xff) | (value & 3) << 8; break;
	case 4: r->dx = (r->dx & 0x100) | value; break;
	case 5: r->dx = (r->dx & 0xff) | (value & 1) << 8; break;
	case 6: r->dy = (r->dy & 0x300) | value; break;
	case 7: r->dy = (r->dy & 0xff) | (value & 3) << 8; break;
	case 8: r->nx = (r->nx & 0x300) | value; break;
	case 9: r->nx = (r->nx & 0xff) | (value & 3) << 8; break;
	case 10: r->ny = (r->ny & 0x300) | value; break;
	case 11: r->ny = (r->ny & 0xff) | (value & 3) << 8; break;
	case 12:
		r->color = value;
		r->waiting = 1;  /* also before a transfer starts: its first byte is the colour set before it */
		r->status &= ~TR;
		vdpCmdExecute(c, time);
		break;
	case 13: r->arg = value; break;
	case 14:
		r->cmd = value;
		start(c, time);
		vdpCmdExecute(c, time);
		break;
	}
}

UInt8 vdpCmdPeek(VdpCmdState* c, UInt8 reg, UInt32 time) {
	const Run* r = &c->r;
	vdpCmdExecute(c, time);
	switch (reg) {
	case 0: return (UInt8)r->sx;
	case 1: return (UInt8)(r->sx >> 8);
	case 2: return (UInt8)r->sy;
	case 3: return (UInt8)(r->sy >> 8);
	case 4: return (UInt8)r->dx;
	case 5: return (UInt8)(r->dx >> 8);
	case 6: return (UInt8)r->dy;
	case 7: return (UInt8)(r->dy >> 8);
	case 8: return (UInt8)r->nx;
	case 9: return (UInt8)(r->nx >> 8);
	case 10: return (UInt8)r->ny;
	case 11: return (UInt8)(r->ny >> 8);
	case 12: return r->color;
	case 13: return r->arg;
	case 14: return r->cmd;
	}
	return 0xff;
}

void vdpSetScreenMode(VdpCmdState* c, int screen, int anyScreen) {
	c->r.shape = screen == 5 ? 0 : screen == 6 ? 1 : screen == 7 ? 2 : screen >= 8 && screen <= 12 ? 3 : anyScreen ? 3 : 4;
}
void vdpSetTimingMode(VdpCmdState* c, UInt8 mode) { c->r.timing = mode; }
UInt8 vdpGetStatus(VdpCmdState* c) { return c->r.status; }
UInt16 vdpGetBorderX(VdpCmdState* c) { return c->r.border; }
/* S#7. Reading it makes room for the next dot of LMCM. */
UInt8 vdpGetColor(VdpCmdState* c) {
	Run* r = &c->r;
	const UInt8 color = r->color;
	if (r->cmd >> 4 == LMCM && (r->status & TR)) { r->status &= ~TR; r->waiting = 1; }
	return color;
}

void vdpCmdFlush(VdpCmdState* c) {
	/* Everything but what waits for the CPU; no command takes longer than this. */
	int n;
	for (n = 0; n < 64 && (c->r.status & CE); n++) {
		const int cmd = c->r.cmd >> 4;
		if ((cmd == HMMC || cmd == LMMC || cmd == LMCM) && !c->r.waiting) return;
		vdpCmdExecute(c, c->r.time + 0x1000000);
	}
}
void vdpCmdFlushAll(void) { if (only) vdpCmdFlush(only); }

VdpCmdState* vdpCmdCreate(int vramSize, UInt8* vram, UInt32 time) {
	VdpCmdState* c = calloc(1, sizeof(*c));
	c->vram = vram;
	c->size = vramSize < 0x20000 ? vramSize : 0x20000;
	c->r.time = time;
	c->r.shape = 4;
	only = c;
	return c;
}
void vdpCmdDestroy(VdpCmdState* c) {
	if (only == c) only = NULL;
	free(c);
}
void vdpCmdSaveState(VdpCmdState* c) {
	SaveState* s = saveStateOpenForWrite("vuvoVdpCmd");
	saveStateSetBuffer(s, "run", &c->r, sizeof(c->r));
	saveStateClose(s);
}
void vdpCmdLoadState(VdpCmdState* c) {
	SaveState* s = saveStateOpenForRead("vuvoVdpCmd");
	saveStateGetBuffer(s, "run", &c->r, sizeof(c->r));
	saveStateClose(s);
	if (c->r.shape > 4) c->r.shape = 4;
}
