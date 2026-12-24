'use strict';
// Fills assets/player from the VuvoRetro web build plus this repo's play page.
// node sync-player.cjs <VuvoRetro packed web dir> <bsnes-web dir> [<extra web dir for snes-notices.js>]
// The packed dir is the VuvoRetro library build (e.g. dist/VuvoRetroLibrary); bsnes-web holds the
// runtime.js and engines.js with the bsnes SNES engine. Writes a list with sizes and SHA-256.
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const [packed, bsnes, extra] = process.argv.slice(2);
if (!packed || !bsnes) throw Error('usage: node sync-player.cjs <packed web dir> <bsnes-web dir> [extra dir]');
const out = path.join(__dirname, 'assets', 'player');
fs.rmSync(out, {recursive: true, force: true});
fs.mkdirSync(out, {recursive: true});
const fromPacked = ['cartridges.js','archives.js','notices.js','storage.js','library.js','input.js','output.js','policy.js',
  'player.js','zipset.js','arcade.js','mame.js','arcade-notices.js','arcade-player.js','nds-assets.js','nds.js',
  'style.css','console.css','arcade.css','system-icons.js','probe.js','bootcheck.js','demos.js','arcade-example.js',
  'i18n.js','i18n-strings.js','choices.js','choices.css','pad-art.css','msx-files.js','apple2-files.js','dos-files.js'];
const copied = [];
const put = (from, name) => { fs.copyFileSync(from, path.join(out, name)); copied.push(name); };
for (const n of fromPacked) put(path.join(packed, n), n);
// Merge the engine's own Apple II labels without changing the phone library.
{
 const f=path.join(out,'i18n-strings.js'),box={};
 require('vm').runInNewContext(fs.readFileSync(f,'utf8'),box);
 const strings=box.VuvoStrings;
 for(const [k,row] of Object.entries(require('./web/apple-strings.json'))){
  if(strings.keys.includes(k))continue;
  strings.keys.push(k);
  for(const [l,v] of Object.entries(row))strings[l].push(v);
 }
 fs.writeFileSync(f,'globalThis.VuvoStrings = '+JSON.stringify(strings)+';\n');
}
// The WebAssembly cores can go back to a moment of the same run too (the marks of play.js), without starting the machine again.
{
  let s = fs.readFileSync(path.join(bsnes, 'runtime.js'), 'utf8');
  const add = (from, to, many = 3) => {
    const a = JSON.stringify(from).slice(1, -1), b = JSON.stringify(to).slice(1, -1), n = s.split(a).length - 1;
    if (n !== many) throw Error('runtime.js: ' + n + ' of ' + many + ' workers have ' + from.slice(0, 40));
    s = s.split(a).join(b);
  };
  add('function audio(pairs) {', `function load(b) {
  // The running machine takes it, at once; only if that one refuses, a fresh one (tests/load-in-place.cjs: both go on alike).
  for (const m of [core,null]) {
    const next = m || power();
    if (!b || !Object.keys(identity).every(k => b[k] === identity[k]) || b.state?.length !== next.state_size() || b.sram?.length !== next.sram_size()) return false;
    state(next).set(b.state);
    battery(next).set(b.sram);
    if (next.load() === 1) { core = next; return true; }
  }
  return false;
}
function audio(pairs) {`);
  add("case 'reset': reset(); break;", "case 'reset': reset(); break;\n        case 'load': if (!load(data.backup)) return self.postMessage({refused:'저장 상태와 배터리를 복원할 수 없습니다.'}); break;");
  // mGBA takes its own state and battery back in place; what does not fit is refused before it is touched.
  add("case 'reset': m._mgbawasm_set_keys(0);", `case 'load': {
            const b = data.backup;
            if (!b || !Object.keys(identity).every(k => b[k] === identity[k]) || !b.sram || b.state?.length !== m._mgbawasm_state_size())
              return self.postMessage({refused:'상태 복원 실패'});
            check(withBytes(b.state, p => m._mgbawasm_state_load(p)) === 1, '상태 복원 실패');
            if (b.sram.length) check(withBytes(b.sram, p => m._mgbawasm_sram_load(p, b.sram.length)) === 1, '배터리 메모리 복원 실패');
            break;
          }
          case 'reset': m._mgbawasm_set_keys(0);`, 1);
  // Master System and Game Gear: cartridges.js takes files whose TMR SEGA mark is wrong or missing, as many real
  // cartridges have it. The core asks for a right one when it starts and for a size that is a power of two, so it
  // gets both here; the mark goes back to the file's own bytes before the first instruction runs.
  {
    const q = t => JSON.stringify(t).slice(1, -1);
    const from = s.indexOf(q('const segaSizes = [256,512,1024')), to = s.indexOf(q("  segaHeader(bytes,bytes.length,system);\n  return bytes;\n}"), from);
    const slot = s.indexOf(q('function prepareRom(bytes,system) {'), from);
    if (from < 0 || slot < from || to < slot || s.indexOf('RetroEngines.register("totalsms"', to) < 0) throw Error('runtime.js: the SMS worker changed');
    s = s.slice(0, from) + q(`const segaSizes = [256,512,1024,0,0,0,0,0,0,0,8,16,32,48,64,128];
let mark = null;
`) + s.slice(slot, to) + q(`  const size = bytes.length;
  if (size < 8192 || size > definition.maxRom) throw fail('SEGA_SIZE','지원하지 않는 게임 용량입니다.');
  let full = segaSizes.includes(size/1024) ? size : 8192;
  while (full < size) full *= 2;
  let rom = bytes;
  if (full !== size) {
    rom = new Uint8Array(full);
    for (let i = 0; i < full; i += size) rom.set(bytes.subarray(0,Math.min(size,full-i)),i);
  }
  const at = Math.min(full,32768)-16, own = rom.slice(at,at+16), region = own[15] >>> 4;
  const named = magic(own,0,'TMR SEGA') && (system === 'gg' ? region >= 5 && region <= 7 : region === 3 || region === 4);
  const flags = (named ? region : system === 'gg' ? 7 : 4) << 4 | segaSizes.indexOf(full/1024);
  mark = null;
  if (!named || own[15] !== flags) {
    const put = Uint8Array.from('TMR SEGA',c => c.charCodeAt(0)), fits = own.slice();
    fits.set(put); fits[15] = flags;
    mark = {at,own,fits,step:full,end:Math.max(full,65536)};
  }
  return rom;
}`) + s.slice(to + q("  segaHeader(bytes,bytes.length,system);\n  return bytes;\n}").length);
    const sms = s.indexOf(q('let mark = null;')), end = s.indexOf('RetroEngines.register("totalsms"', sms);
    let part = s.slice(sms, end);
    const change = (a, b) => { if (part.split(q(a)).length !== 2) throw Error('runtime.js: the SMS worker has no ' + a.slice(0, 40)); part = part.replace(q(a), () => q(b)); };
    change('.set(image);', `.set(image);
  if (mark) view(m,m.rom_ptr(image.length)+mark.at,16).set(mark.fits);`);
    change("=== 1,'카트리지를 시작할 수 없습니다.');", `=== 1,'카트리지를 시작할 수 없습니다.');
  // A small cartridge was repeated up to 64 KiB by the start, with the mark.
  if (mark) for (let at = mark.at; at < mark.end; at += mark.step) view(m,m.rom_ptr(image.length)+at,16).set(mark.own);`);
    s = s.slice(0, sms) + part + s.slice(end);
  }
  fs.writeFileSync(path.join(out, 'runtime.js'), s);
  copied.push('runtime.js');
}
put(path.join(bsnes, 'engines.js'), 'engines.js');
// native-cores.js: Workers whose core runs in the app. bsnes keeps its own parser, digest and checksum
// (everything before the shared worker template) without the WebAssembly bytes; the libretro cores use
// the same digest and checksum with web/native-roms.js.
{
  const runtime = fs.readFileSync(path.join(bsnes, 'runtime.js'), 'utf8');
  const at = runtime.indexOf('RetroEngines.register("bsnes"');
  const start = runtime.lastIndexOf('const source = "', at);
  if (at < 0 || start < 0) throw Error('bsnes source not found in runtime.js');
  let i = start + 'const source = '.length + 1;
  while (runtime[i] !== '"') i += runtime[i] === '\\' ? 2 : 1;
  const worker = JSON.parse(runtime.slice(start + 'const source = '.length, i + 1));
  const cut = worker.indexOf('// Classic Worker.');
  if (cut < 0 || !worker.includes('function prepareRom') || !worker.includes('async function checksum')) throw Error('bsnes worker layout changed');
  const head = worker.slice(0, cut).replace(/const wasmBase64 = "[^"]*";/, '');
  if (head.includes('wasmBase64')) throw Error('bsnes worker still holds WebAssembly');
  const hashes = head.slice(head.indexOf('  async function digest'), head.indexOf('  function magic'));
  if (!hashes.includes('async function checksum')) throw Error('bsnes worker layout changed');
  const web = n => fs.readFileSync(path.join(__dirname, 'web', n), 'utf8');
  const tail = web('native-worker.js') + '\n})();\n';
  // The engines' versions and limits are the page's own (engines.js), so they cannot drift apart.
  const inspect = {};
  require('vm').runInNewContext(fs.readFileSync(path.join(bsnes, 'engines.js'), 'utf8')
    .replace('const approved = new Map()', 'globalThis.definitions = definitions; const approved = new Map()'), {globalThis: inspect, T: k => k, Object, Map});
  const sources = {bsnes: head + tail}, cores = [];
  for (const [id, core] of [['blastem', 1], ['geargrafx', 2], ['pcsx-rearmed', 3], ['bluemsx', 4], ['applewin', 5], ['dosbox-pure', 6]]) {
    const d = inspect.definitions.find(d => d.engine.id === id), [t] = d.targets;
    const definition = {id, version: d.engine.version, core, discs: core >= 3, block: core >= 4, mask: t.mask, maxRom: t.limits.rom, targets: [{system: t.system, platform: t.platform}]};
    sources[id] = "(() => {\n'use strict';\nconst definition = " + JSON.stringify(definition) + ';\n' + hashes + web('native-roms.js') + tail;
    cores.push([id, d.engine.version]);
  }
  const nds = {core:7,id:'melonds',version:'1.1-b86390e4-v1',mask:4095,maxRom:512*1024*1024,targets:[{system:'nds'}]};
  sources.melonds = "(() => {\n'use strict';\nconst definition = " + JSON.stringify(nds) + ';\n' + hashes + web('native-roms.js') + tail;
  fs.writeFileSync(path.join(out, 'native-cores.js'), "// Generated by sync-player.cjs from web/native-*.js. GPL-3.0-or-later.\n(() => {\n'use strict';\n  const sources = " + JSON.stringify(sources) + ';\n  const cores = ' + JSON.stringify(cores) + ';\n' + web('native-host.js') + '})();\n');
  copied.push('native-cores.js');
}
put(path.join(extra || path.join(packed, '..'), 'snes-notices.js'), 'snes-notices.js');
put(path.join(__dirname, 'web', 'disc-game.js'), 'disc-game.js');
put(path.join(__dirname, 'web', 'play.html'), 'play.html');
put(path.join(__dirname, 'web', 'play.js'), 'play.js');
put(path.join(__dirname, 'web', 'play.css'), 'play.css');
const addPads=require('./pad-input.cjs');
for(const n of ['input.js','arcade-player.js','mame.js']){
  const f=path.join(out,n);fs.writeFileSync(f,addPads(n,fs.readFileSync(f,'utf8').replaceAll('\r','')))
}
for (const n of ['marks.js', 'keyboard.js', 'keyboard.css','pads.js','pads.css']) put(path.join(__dirname, 'web', n), n);
put(path.join(__dirname, 'web', 'psp-native.js'), 'psp-native.js');
// The scenery behind each machine's games.
put(path.join(__dirname, 'web', 'skins.css'), 'skins.css');
fs.mkdirSync(path.join(out, 'skins'));
for (const n of fs.readdirSync(path.join(__dirname, 'web', 'skins'))) put(path.join(__dirname, 'web', 'skins', n), 'skins/' + n);
for (const n of ['core-notices.js', 'check.html', 'scene.js', 'check.js', 'check-timers.js', 'saves.html', 'saves.js']) put(path.join(__dirname, 'web', n), n);
for (const dir of ['data', 'engine']) {
  fs.mkdirSync(path.join(out, dir));
  for (const n of fs.readdirSync(path.join(packed, dir))) {
    if (dir === 'engine' && n.startsWith('psp-')) continue;  // PSP runs natively (PPSSPP), not in the page
    put(path.join(packed, dir, n), dir + '/' + n);
  }
}
// Every script the page names must be here.
for (const page of ['play.html', 'check.html', 'saves.html']) {
  const html = fs.readFileSync(path.join(out, page), 'utf8');
  for (const [, src] of html.matchAll(/src="([^"]+)"/g)) if (!copied.includes(src)) throw Error('missing ' + src + ' in ' + page);
}
for (const [, src] of fs.readFileSync(path.join(out, 'skins.css'), 'utf8').matchAll(/url\(([^)]+)\)/g)) if (!copied.includes(src)) throw Error('missing ' + src + ' in skins.css');
const list = copied.sort().map(n => {
  const b = fs.readFileSync(path.join(out, n));
  return n + ' ' + b.length + ' ' + crypto.createHash('sha256').update(b).digest('hex');
});
fs.writeFileSync(path.join(__dirname, 'player-files.txt'), list.join('\n') + '\n');
console.log(JSON.stringify({files: copied.length, bytes: list.reduce((a, l) => a + +l.split(' ')[1], 0)}));
