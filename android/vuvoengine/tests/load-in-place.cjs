'use strict';
// The WebAssembly cores: a state taken back by the machine that is running must go on exactly as on a fresh machine.
// node tests/load-in-place.cjs <runtime.js> <folder with test.gb …>
const fs = require('fs'), path = require('path'), vm = require('vm'), {webcrypto, createHash} = require('crypto');
const [runtime, games] = process.argv.slice(2), text = fs.readFileSync(runtime, 'utf8');
const sources = [...text.matchAll(/const source = ("(?:[^"\\]|\\.)*")/g)].map(m => JSON.parse(m[1])).filter(s => s.includes('function audio(pairs) {'));
const hash = b => createHash('sha256').update(b).digest('hex').slice(0, 12);
async function start(source, system, rom) {
  const out = [], self = {postMessage: v => out.push(v), close() {}};
  const g = {self, postMessage: self.postMessage, close() {}, WebAssembly, crypto: webcrypto, atob, TextEncoder, TextDecoder, console, performance, setTimeout, Uint8Array, Uint8ClampedArray, Int16Array, Uint32Array, Float32Array, Int32Array, DataView, ArrayBuffer};
  vm.createContext(g); vm.runInContext(source.trimEnd().replace(/\}\)\(\);$/, 'self.fresh=b=>{const n=power();state(n).set(b.state);battery(n).set(b.sram);if(n.load()!==1)throw 1;core=n}\n})();'), g);
  const handler = self.onmessage || g.onmessage;
  const ask = async data => { out.length = 0; await handler({data}); const r = out[0]; if (!r || r.error || r.refused) throw Error(JSON.stringify(r)); return r.value; };
  await ask({op: 'open', system, rom, backup: null});
  return {ask, fresh: self.fresh};
}
(async () => {
  let bad = 0;
  for (const [system, file] of [['snes', 'test.sfc'], ['nes', 'test.nes'], ['gb', 'test.gb'], ['gg', 'test.gg'], ['sms', 'test.sms']]) {
    const rom = new Uint8Array(fs.readFileSync(path.join(games, file)));
    const source = sources.find(s => new RegExp(`"system":"${system}"`).test(s));
    if (!source) { console.log(system, 'other core'); continue; }
    const s = await start(source, system, rom), play = async n => { let f; for (let i = 0; i < n; i++) f = await s.ask({op: 'frame', mask: (i >> 3) & 1 ? 128 : 0}); return f; };
    await play(90); const copy = await s.ask({op: 'snapshot'});
    const end = async () => { const f = await play(120), t = await s.ask({op: 'snapshot'}); return [hash(f.rgba), hash(t.state), hash(t.sram)].join(' '); };
    await play(70);
    let t = performance.now(); s.fresh(copy); const freshMs = performance.now() - t, a = await end();
    t = performance.now(); await s.ask({op: 'load', backup: copy}); const ms = performance.now() - t, b = await end();
    for (let i = 0; i < 60; i++) { await s.ask({op: 'load', backup: copy}); await play(2); }
    await s.ask({op: 'load', backup: copy}); const c = await end();
    if (a !== b || a !== c) bad++;
    console.log(system, a === b && a === c ? 'same' : `DIFFERENT ${a} | ${b} | ${c}`, `fresh ${freshMs.toFixed(0)} ms, load ${ms.toFixed(0)} ms`);
  }
  process.exit(bad ? 1 : 0);
})().catch(e => { console.error(String(e.stack || e).slice(0, 500)); process.exit(1); });
