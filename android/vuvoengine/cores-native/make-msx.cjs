// Makes our own small MSX2 cartridge for checking the MSX engine, as the block the app sends:
// node make-msx.cjs <out folder>. It draws with every command of the V9938, then shows which of the
// two triggers, cursor keys and letters are held and plays a tone. GPL-3.0-or-later, (c) 2026 GNSOFTECH.
const fs = require('fs'), path = require('path');
const code = [], labels = {}, fixes = [], BASE = 0x4000;
const b = (...x) => code.push(...x), here = () => BASE + code.length;
const label = n => { labels[n] = here(); };
const w = n => { if (typeof n === 'string') { fixes.push([code.length, n, 2]); b(0, 0); } else b(n & 255, n >> 8); };
const jr = (op, n) => { b(op); fixes.push([code.length, n, 1]); b(0); };
const call = n => { b(0xcd); w(n); };
const reg = (r, v) => b(0x3e, v, 0xd3, 0x99, 0x3e, 0x80 | r, 0xd3, 0x99);
b(0x41, 0x42); w('start'); while (code.length < 16) b(0);
// A: number of the status register -> A: its value. Leaves S#0 chosen.
label('status'); b(0xd3, 0x99, 0x3e, 0x8f, 0xd3, 0x99, 0xdb, 0x99, 0xf5); reg(15, 0); b(0xf1, 0xc9);
label('ready'); b(0x3e, 2); call('status'); b(0x1f); jr(0x38, 'ready'); b(0xc9);  // until CE is 0
label('command'); call('ready'); reg(17, 32); b(0x01, 0x9b, 15, 0xed, 0xb3, 0xc9);  // HL: the 15 registers; OTIR
const lists = [];
const cmd = (sx, sy, dx, dy, nx, ny, clr, arg, op) => {
	const n = 'list' + lists.length;
	lists.push([n, [sx & 255, sx >> 8, sy & 255, sy >> 8, dx & 255, dx >> 8, dy & 255, dy >> 8, nx & 255, nx >> 8, ny & 255, ny >> 8, clr, arg, op]]);
	b(0x21); w(n); call('command');
};
const HMMC = 0xf0, YMMM = 0xe0, HMMM = 0xd0, HMMV = 0xc0, LMMC = 0xb0, LMCM = 0xa0, LMMM = 0x90, LMMV = 0x80, LINE = 0x70, SRCH = 0x60, PSET = 0x50, POINT = 0x40;
const box = (x, y, color) => cmd(0, 0, x, y, 16, 16, color * 17, 0, HMMV);
label('start'); b(0xf3);
reg(0, 6); reg(1, 0x40); reg(2, 0x1f); reg(8, 0x0a); reg(9, 0x80); reg(7, 4); reg(25, 0);
// Our own colours: R, G and B are the bits of the number, half as strong below 8.
reg(16, 0);
for (let i = 0; i < 16; i++) { const v = i & 8 ? 7 : 4; b(0x3e, (i & 1 ? v : 0) << 4 | (i & 4 ? v : 0), 0xd3, 0x9a, 0x3e, i & 2 ? v : 0, 0xd3, 0x9a); }
cmd(0, 0, 0, 0, 256, 212, 0, 0, HMMV);
cmd(0, 0, 8, 8, 32, 24, 0x9a, 0, HMMV);             // stripes 9 and 10
cmd(8, 8, 48, 8, 32, 24, 0, 0, HMMM);               // the same again
cmd(79, 31, 119, 31, 32, 24, 0, 0x0c, HMMM);        // and from its far corner
cmd(0, 0, 129, 8, 13, 24, 12, 0, LMMV);             // 13 dots wide, from an odd one
cmd(129, 8, 145, 8, 13, 24, 0, 0, LMMM);
cmd(8, 8, 161, 8, 31, 24, 0, 0, LMMM);              // stripes moved by one dot
cmd(0, 0, 200, 8, 32, 24, 9, 0, LMMV); cmd(0, 0, 208, 12, 16, 16, 15, 3, LMMV | 3);  // XOR: 6
for (const [x1, y1, nx, ny, arg] of [[8, 40, 60, 20, 0], [8, 60, 60, 20, 8], [80, 40, 24, 10, 1], [104, 40, 24, 10, 5], [130, 40, 30, 30, 0]])
	cmd(0, 0, x1, y1, nx, ny, 15, arg, LINE);
cmd(0, 8, 8, 72, 0, 24, 0, 0, YMMM);                // rows 8-31 again at 72, to the right edge
// HMMC: 16 bytes of 2 dots, 4 rows, colours counted up by the CPU.
cmd(0, 0, 8, 104, 32, 4, 0x00, 0, HMMC); reg(17, 0x80 | 44); b(0x06, 63, 0xaf);
label('send'); b(0xc6, 0x11, 0xd3, 0x9b, 0xf5, 0xf1); jr(0x10, 'send');
// LMMC: 8 dots, 4 rows.
cmd(0, 0, 49, 104, 8, 4, 1, 0, LMMC); reg(17, 0x80 | 44); b(0x06, 31, 0x3e, 1);
label('dots'); b(0x3c, 0xd3, 0x9b, 0xf5); label('room'); b(0x3e, 2); call('status'); b(0xcb, 0x47); jr(0x28, 'full'); b(0x17); jr(0x30, 'room'); label('full'); b(0xf1); jr(0x10, 'dots');
// LMCM: read four dots of the stripes; a green box when they are 9 10 9 10.
cmd(8, 8, 0, 0, 4, 1, 0, 0, LMCM); b(0x21); w(0xc000); b(0x06, 4);
label('take'); b(0x3e, 2); call('status'); b(0x17); jr(0x30, 'take'); b(0x3e, 7); call('status'); b(0x77, 0x23); jr(0x10, 'take');
const verdict = (x, tests) => { for (const t of tests) { t(); jr(0x20, 'no' + x); } box(x, 120, 10); jr(0x18, 'done' + x); label('no' + x); box(x, 120, 9); label('done' + x); };
const mem = (a, v) => () => { b(0x3a); w(a); b(0xfe, v); };
const stat = (n, v, mask = 255) => () => { b(0x3e, n); call('status'); b(0xe6, mask, 0xfe, v); };
verdict(8, [mem(0xc000, 9), mem(0xc001, 10), mem(0xc002, 9), mem(0xc003, 10)]);
// SRCH for colour 12 from the left in row 10: at 129; to the left from 255, the first dot that is not 0: 231.
cmd(0, 10, 0, 0, 0, 0, 12, 0, SRCH); call('ready'); verdict(32, [stat(2, 0x10, 0x10), stat(8, 129), stat(9, 0xfe)]);
cmd(255, 10, 0, 0, 0, 0, 0, 6, SRCH); call('ready'); verdict(56, [stat(2, 0x10, 0x10), stat(8, 231)]);
cmd(129, 10, 0, 0, 0, 0, 0, 0, POINT); call('ready'); verdict(80, [stat(7, 12)]);
cmd(0, 0, 130, 200, 0, 0, 14, 0, PSET);
cmd(0, 200, 0, 0, 0, 0, 14, 0, SRCH); call('ready'); verdict(104, [stat(2, 0x10, 0x10), stat(8, 130)]);
cmd(0, 201, 0, 0, 0, 0, 14, 0, SRCH); call('ready'); verdict(128, [stat(2, 0, 0x10)]);
// A tone of 440 Hz on the PSG.
for (const [r, v] of [[0, 254], [1, 0], [7, 0xbe], [8, 10]]) b(0x3e, r, 0xd3, 0xa0, 0x3e, v, 0xd3, 0xa1);
// For ever: a box that walks, and one for each thing held.
b(0x3e, 8, 0x32); w(0xc010);
label('loop');
b(0xdb, 0x99, 0x17); jr(0x30, 'loop');  // the next picture
b(0x3a); w(0xc010); b(0x3c, 0x32); w(0xc010);
b(0x32); w(0xc024); b(0x21); w('walk'); b(0x11); w(0xc020); b(0x01, 15, 0, 0xed, 0xb0, 0x3a); w(0xc010); b(0x32); w(0xc024); b(0x21); w(0xc020); call('command');
const shown = (i, test) => {  // test leaves Z = held
	test(); b(0x3e, 0x44); jr(0x20, 'off' + i); b(0x3e, 0xff); label('off' + i);
	b(0x32); w(0xc04c); b(0x21); w('spot'); b(0x11); w(0xc040); b(0x01, 12, 0, 0xed, 0xb0, 0x3e, 8 + 20 * i, 0x32); w(0xc044);
	b(0xaf, 0x32); w(0xc04d); b(0x3e, HMMV, 0x32); w(0xc04e); b(0x21); w(0xc040); call('command');
};
const key = (row, bit) => () => b(0xdb, 0xaa, 0xe6, 0xf0, 0xf6, row, 0xd3, 0xaa, 0xdb, 0xa9, 0xcb, 0x47 | bit << 3);
const joy = bit => () => b(0x3e, 15, 0xd3, 0xa0, 0xdb, 0xa2, 0xe6, 0xbf, 0xd3, 0xa1, 0x3e, 14, 0xd3, 0xa0, 0xdb, 0xa2, 0xcb, 0x47 | bit << 3);
[joy(0), joy(1), joy(2), joy(3), joy(4), joy(5), key(8, 0), key(8, 4), key(8, 7), key(2, 6), key(5, 7), key(7, 7)].forEach((t, i) => shown(i, t));
b(0xc3); w('loop');
label('walk'); b(0, 0, 0, 0, 0, 0, 150, 0, 8, 0, 8, 0, 0x33, 0, HMMV);
label('spot'); b(0, 0, 0, 0, 0, 0, 180, 0, 16, 0, 16, 0);
for (const [n, x] of lists) { label(n); b(...x); }
for (const [at, n, size] of fixes) {
	const to = labels[n];
	if (to === undefined) throw new Error('no ' + n);
	if (size === 2) { code[at] = to & 255; code[at + 1] = to >> 8; continue; }
	const d = to - (BASE + at + 1);
	if (d < -128 || d > 127) throw new Error('too far: ' + n);
	code[at] = d & 255;
}
if (code.length > 0x4000) throw new Error('too long');
const rom = Buffer.concat([Buffer.from(code)], 0x4000);
// "VMSX", machine, count, 0, 0, then role, 0, 0, 0, size, bytes (msx/parts.c).
const pack = (machine, ...parts) => Buffer.concat([Buffer.from([0x56, 0x4d, 0x53, 0x58, machine, parts.length, 0, 0]),
	...parts.flatMap(([role, data]) => { const h = Buffer.alloc(8); h[0] = role; h.writeUInt32LE(data.length, 4); return [h, data, Buffer.alloc(-data.length & 3)]; })]);
module.exports = {pack};
if (require.main === module) {
	fs.mkdirSync(process.argv[2], {recursive:true});
	for (const machine of [2, 3]) fs.writeFileSync(path.join(process.argv[2], `vuvo-${machine}.vmsx`), pack(machine, [1, rom]));
	fs.writeFileSync(path.join(process.argv[2], 'vuvo.rom'), rom);
}
