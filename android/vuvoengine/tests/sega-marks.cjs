'use strict';
// Master System and Game Gear cartridges whose TMR SEGA mark is wrong or missing must start and run as one with a
// right mark does, and read their own bytes, not the mark the core was given. Only own programs in memory.
// node tests/sega-marks.cjs [runtime.js]
const fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert/strict'), {webcrypto} = require('crypto');
const text = fs.readFileSync(process.argv[2] || path.join(__dirname, '../assets/player/runtime.js'), 'utf8');
const source = [...text.matchAll(/const source = ("(?:[^"\\]|\\.)*")/g)].map(m => JSON.parse(m[1])).find(s => s.includes('"id":"totalsms"'));
const CODES = [256,512,1024,0,0,0,0,0,0,0,8,16,32,48,64,128];
// The program writes to the battery: the last byte of the mark's place (7FFF), then the first byte of every 16 KiB bank.
function program(kib, tail) {
  const b = new Uint8Array(kib * 1024), banks = Math.max(1, Math.ceil(kib / 16));
  for (let i = 0; i < banks; i++) if (i * 16384 < b.length) b[i * 16384 + (i ? 0 : 0x100)] = 0xa0 + i;
  const top = Math.min(b.length, 32768) - 1;
  b.set([0xf3,0x31,0xf0,0xdf, 0x3e,0x08,0x32,0xfc,0xff, 0x3a,top & 255,top >> 8,0x32,0x00,0x80,
    0x21,0x01,0x80, 0x0e,0x01, // ld hl,8001 ; ld c,1
    0x79,0x32,0xfe,0xff, 0x3a,0x00,0x40, 0x77,0x23,0x0c, 0x79,0xfe,Math.max(2,banks), 0x20,0xf1, 0x18,0xfe]); // slot 1 = bank c … jr nz ; jr $
  if (tail) b.set(tail, top - 15);
  return b;
}
const mark = flags => Uint8Array.from([...'TMR SEGA'].map(c => c.charCodeAt(0)).concat(0,0,0,0,0,0,0,flags));
async function run(system, rom) {
  const out = [], self = {postMessage: v => out.push(v), close() {}}, g = {self, WebAssembly, crypto: webcrypto, atob, TextEncoder, console, Uint8Array, Uint8ClampedArray, Int16Array, Float32Array};
  vm.createContext(g); vm.runInContext(source, g);
  const ask = async data => { out.length = 0; await self.onmessage({data}); const r = out[0]; if (!r || r.error || r.refused) throw Error(r?.refused || r?.error?.message || JSON.stringify(r)); return r.value; };
  await ask({op: 'open', system, rom, backup: null});
  for (let i = 0; i < 3; i++) await ask({op: 'frame', mask: 0});
  const first = await ask({op: 'snapshot'});
  await ask({op: 'reset'}); await ask({op: 'frame', mask: 0});
  await ask({op: 'load', backup: first});
  return Array.from(first.sram.slice(0, 65));
}
(async () => {
  for (const system of ['sms','gg']) {
    const good = system === 'gg' ? 7 : 4, other = system === 'gg' ? 4 : 6;
    for (const kib of [8,16,32,48,64,128,256,512,1024]) {
      const code = CODES.indexOf(kib), banks = Math.max(2, Math.ceil(kib / 16));
      for (const [what, tail, own] of [['맞는 표시',mark(good<<4|code),good<<4|code],['틀린 용량',mark(good<<4|(code===12?15:12)),good<<4|(code===12?15:12)],
        ['없는 용량',mark(good<<4|5),good<<4|5],['다른 기종',mark(other<<4|code),other<<4|code],['표시 없음',null,0]]) {
        const got = await run(system, program(kib, tail)), name = `${system} ${kib} KiB ${what}`;
        assert.equal(got[0], own, name + ': 게임이 읽은 자기 바이트');
        if (kib >= 32) for (let c = 1; c < banks; c++) assert.equal(got[c], kib === 48 && c === 3 ? 0 : 0xa0 + c, name + ': 뱅크 ' + c);
      }
    }
    // A size that is no power of two repeats from its start.
    const odd = await run(system, program(96, null));
    assert.deepEqual(odd.slice(1, 6), [0xa1,0xa2,0xa3,0xa4,0xa5], system + ' 96 KiB');
    await assert.rejects(run(system, new Uint8Array(4096)), /용량/);
  }
  console.log('마스터 시스템·게임기어: 표시가 틀리거나 없는 카트리지 92가지 통과');
})().catch(e => { console.error(String(e.stack || e).slice(0, 700)); process.exit(1); });
