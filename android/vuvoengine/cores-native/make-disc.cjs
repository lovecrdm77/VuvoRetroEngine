// Our own PlayStation test discs (no game data), GPL-3.0-or-later: node make-disc.cjs <out folder>
// Writes vuvo-1.cue/.bin and vuvo-2.cue/.bin. The program keeps reading one sector of the disc and fills
// the screen with the colour stored there (disc 1 green, disc 2 blue), so a disc change is seen on the
// screen; the 16 blocks near the bottom are the pad's buttons, white while held:
// select L3 R3 start up right down left L2 R2 L1 R1 triangle circle cross square.
const fs = require('fs'), path = require('path');
const BASE = 0x80010000, PAD = 0x80018000, SECTOR = 100, TOTAL = 400;
const code = [], labels = {}, fix = [], jumps = [];
const [zero, v0, a0, a1, a2, a3, t0, t1, t2, t3, s0, s1, s2, s3, s4, ra] = [0, 2, 4, 5, 6, 7, 8, 9, 10, 11, 16, 17, 18, 19, 20, 31];
const op = v => code.push(v >>> 0), nop = () => op(0);
const I = (o, rs, rt, imm) => op((o << 26 | rs << 21 | rt << 16 | imm & 0xffff) >>> 0), R = (rs, rt, rd, sh, fn) => op(rs << 21 | rt << 16 | rd << 11 | sh << 6 | fn);
const li = (r, v) => { I(15, 0, r, v >>> 16); I(13, r, r, v); };
const addiu = (rt, rs, i) => I(9, rs, rt, i), andi = (rt, rs, i) => I(12, rs, rt, i);
const lbu = (rt, o, rs) => { I(36, rs, rt, o); nop(); }, sb = (rt, o, rs) => I(40, rs, rt, o), sw = (rt, o, rs) => I(43, rs, rt, o);
const label = n => { labels[n] = code.length; };
const bne = (rs, rt, to) => { fix.push([code.length, to]); I(5, rs, rt, 0); nop(); }, beq = (rs, rt, to) => { fix.push([code.length, to]); I(4, rs, rt, 0); nop(); };
const jal = to => { jumps.push([code.length, to]); op(3 << 26 >>> 0); nop(); }, ret = r => { R(r, 0, 0, 0, 8); nop(); };
const bios = n => { li(t0, 0xb0); addiu(t1, zero, n); R(t0, 0, ra, 0, 9); nop(); };
const out = (v, o) => { addiu(t0, zero, v); sb(t0, 0x800 + o, s0); };   // to the CD controller
const gp0 = v => { li(t0, v); sw(t0, 0x810, s0); }, gp1 = v => { li(t0, v); sw(t0, 0x814, s0); };
// A CD command with fixed parameters; the answer kind (3 done, 5 error) in v0.
const command = (c, ...params) => { jal('ready'); for (const p of params) out(p, 2); out(c, 1); jal('answer'); addiu(t0, zero, 5); beq(v0, t0, 'init'); };

li(s0, 0x1f801000); li(s4, PAD); li(s2, 0x404040); li(s3, 0);
gp1(0); gp1(0x08000001); gp1(0x05000000); gp1(0x06c60260); gp1(0x07040010); gp1(0x03000000);
gp0(0xe1000400); gp0(0xe3000000); gp0(0xe4000000 | 239 << 10 | 319); gp0(0xe5000000); gp0(0xe6000000);
li(a0, PAD); addiu(a1, zero, 34); li(a2, PAD + 64); addiu(a3, zero, 34); bios(0x12); bios(0x13);
li(s0, 0x1f801000);
label('init');
out(1, 0); out(0x1f, 2); out(0, 0);          // the controller may raise its answers
jal('draw');
jal('ready'); out(0x0a, 1); jal('answer'); addiu(t0, zero, 5); beq(v0, t0, 'init'); jal('answer');
command(0x0e, 0x80);
label('loop');
jal('draw');
const msf = SECTOR + 150, bcd = n => Math.floor(n / 10) << 4 | n % 10;
command(0x02, bcd(Math.floor(msf / 4500)), bcd(Math.floor(msf / 75) % 60), bcd(msf % 75));
command(0x06);
jal('answer'); addiu(t0, zero, 1); bne(v0, t0, 'init');
out(0, 0); out(0x80, 3);
lbu(t1, 0x802, s0); lbu(t2, 0x802, s0); lbu(t3, 0x802, s0);
R(0, t2, t2, 8, 0); R(0, t3, t3, 16, 0); R(t1, t2, s2, 0, 0x25); R(s2, t3, s2, 0, 0x25);
out(0, 3);
command(0x09); jal('answer');
beq(zero, zero, 'loop');

label('ready');                                // not busy, old answers dropped
out(0, 0);
label('busy'); lbu(t1, 0x800, s0); andi(t1, t1, 0x80); bne(t1, zero, 'busy');
out(1, 0); out(0x5f, 3); out(0, 0); ret(ra);

label('answer');                               // waits for one; after a long silence: an error
out(1, 0); li(t2, 0x200000);
label('wait'); lbu(v0, 0x803, s0); andi(v0, v0, 7); addiu(t2, t2, -1); beq(t2, zero, 'silent'); beq(v0, zero, 'wait');
out(0x1f, 3); out(0, 0); ret(ra);
label('silent'); out(0, 0); addiu(v0, zero, 5); ret(ra);

label('draw');
li(t0, 0x02000000); R(t0, s2, t0, 0, 0x25); sw(t0, 0x810, s0); gp0(0); gp0(240 << 16 | 320);
addiu(s3, s3, 1);                              // a bar that grows with every pass
gp0(0x02ffffff); gp0(16 << 16); andi(t0, s3, 15); R(0, t0, t0, 4, 0); li(t1, 8 << 16 | 16); R(t0, t1, t0, 0, 0x21); sw(t0, 0x810, s0);
lbu(t1, 2, s4); lbu(t2, 3, s4); R(0, t2, t2, 8, 0); R(t1, t2, t1, 0, 0x25);
for (let i = 0; i < 16; i++) {
	R(0, t1, t2, i, 2); andi(t2, t2, 1);
	li(t3, 0x02ffffff); beq(t2, zero, 'held' + i); li(t3, i & 1 ? 0x02202020 : 0x02303030); label('held' + i);
	sw(t3, 0x810, s0); gp0(192 << 16 | 32 + i * 16); gp0(16 << 16 | 16);
}
ret(ra);

for (const [at, to] of fix) code[at] = (code[at] | (labels[to] - at - 1) & 0xffff) >>> 0;
for (const [at, to] of jumps) code[at] = (code[at] | (BASE + labels[to] * 4 & 0x0fffffff) >>> 2) >>> 0;
const body = Buffer.alloc(Math.ceil(code.length * 4 / 2048) * 2048);
code.forEach((v, i) => body.writeUInt32LE(v, i * 4));
const exe = Buffer.alloc(2048 + body.length);
exe.write('PS-X EXE', 0, 'latin1'); body.copy(exe, 2048);
for (const [o, v] of [[0x10, BASE], [0x18, BASE], [0x1c, body.length], [0x30, 0x801ffff0]]) exe.writeUInt32LE(v >>> 0, o);

const both = n => { const b = Buffer.alloc(8); b.writeUInt32LE(n, 0); b.writeUInt32BE(n, 4); return b; };
function record(name, at, size, dir) {
	const id = Buffer.from(name, 'latin1'), b = Buffer.alloc(33 + id.length + (id.length % 2 ? 0 : 1));
	b[0] = b.length; both(at).copy(b, 2); both(size).copy(b, 10); b[25] = dir ? 2 : 0; b[28] = 1; b[31] = 1; b[32] = id.length; id.copy(b, 33);
	return b;
}
for (const [n, colour] of [[1, 0x308020], [2, 0xa04020]]) {
	const serial = 'VUVO_00' + n + '.01', sectors = new Map();
	const put = (at, data) => { for (let i = 0; i * 2048 < data.length; i++) sectors.set(at + i, data.subarray(i * 2048, (i + 1) * 2048)); };
	const pvd = Buffer.alloc(2048, 0);
	pvd[0] = 1; pvd.write('CD001', 1, 'latin1'); pvd[6] = 1; pvd.write('PLAYSTATION'.padEnd(32), 8, 'latin1'); pvd.write(('VUVO TEST ' + n).padEnd(32), 40, 'latin1');
	both(TOTAL).copy(pvd, 80); pvd[120] = pvd[123] = pvd[124] = pvd[127] = 1; pvd[129] = 8; pvd[130] = 8; both(10).copy(pvd, 132); pvd.writeUInt32LE(19, 140);
	record('\0', 18, 2048, true).copy(pvd, 156);
	put(16, pvd);
	put(17, Buffer.from('\xffCD001\x01', 'latin1'));
	const cnf = Buffer.from('BOOT = cdrom:\\' + serial + ';1\r\nTCB = 4\r\nEVENT = 10\r\nSTACK = 801FFFF0\r\n', 'latin1');
	put(18, Buffer.concat([record('\0', 18, 2048, true), record('\x01', 18, 2048, true), record('SYSTEM.CNF;1', 20, cnf.length), record(serial + ';1', 24, exe.length)]));
	put(19, Buffer.from([1, 0, 18, 0, 0, 0, 1, 0, 0, 0]));
	put(20, cnf); put(24, exe);
	const mark = Buffer.alloc(2048); mark.writeUInt32LE(colour, 0); put(SECTOR, mark);
	const bin = Buffer.alloc(TOTAL * 2352);
	for (let i = 0; i < TOTAL; i++) {
		const at = i * 2352, t = i + 150;
		bin.fill(0xff, at + 1, at + 11);
		bin[at + 12] = bcd(Math.floor(t / 4500)); bin[at + 13] = bcd(Math.floor(t / 75) % 60); bin[at + 14] = bcd(t % 75); bin[at + 15] = 2;
		bin[at + 18] = bin[at + 22] = 8;
		sectors.get(i)?.copy(bin, at + 24);
	}
	fs.writeFileSync(path.join(process.argv[2], 'vuvo-' + n + '.bin'), bin);
	// Other capitals than the file on purpose, as sheets often have.
	fs.writeFileSync(path.join(process.argv[2], 'vuvo-' + n + '.cue'), 'FILE "VUVO-' + n + '.BIN" BINARY\r\n  TRACK 01 MODE2/2352\r\n    INDEX 01 00:00:00\r\n');
}
console.log('words', code.length);
