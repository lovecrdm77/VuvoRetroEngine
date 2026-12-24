// VuvoRetro: which ZIPs hold a DOS game. The ZIP itself is the game (DOSBox Pure plays it as it is and
// chooses the program to start); here it only has to be told apart from the other ZIPs of a folder.
// Nothing is known but names and the first bytes of a program: collections differ in everything else.
(() => {
  'use strict';
  const PROGRAM = /\.(exe|com)$/i, FILE = /\.dosz$/i;
  // Tools and set-up programs: they tell nothing about the game, so they are looked at last.
  const TOOL = /(setup|install|uninst|config|dos4gw|dos32a|cwsdpmi|readme|univbe|unzip|^unins)/i;
  const LOOKS = 6, HEAD = 4096;
  const u16 = (b,p) => b[p] | b[p+1] << 8;
  // The first bytes of a ZIP member as they were before packing; null when only DOS packers knew the method.
  async function start(b,method,length = HEAD) {
    if (method === 0) return b;
    if (method !== 8) return null;
    const s = new DecompressionStream('deflate-raw'), out = [];
    const read = (async () => {
      const r = s.readable.getReader();
      let n = 0;
      try { while (n < length) { const {done,value} = await r.read(); if (done) break; out.push(value); n += value.length; } } catch {}
      r.cancel().catch(() => {});
    })();
    const w = s.writable.getWriter();
    w.write(b).catch(() => {});
    w.close().catch(() => {});  // the rest of the member is missing
    await read;
    const all = new Uint8Array(out.reduce((n,x) => n+x.length,0));
    let at = 0;
    for (const x of out) { all.set(x,at); at += x.length; }
    return all;
  }
  // A Windows or OS/2 program has its own header behind the DOS one, which only says what it needs.
  function windows(b) {
    if (b.length < 0x40 || b[0] !== 0x4d || b[1] !== 0x5a) return false;
    const at = u16(b,0x3c)+u16(b,0x3e)*0x10000;
    return at >= 0x40 && at+2 <= b.length && (b[at] === 0x50 || b[at] === 0x4e) && b[at+1] === 0x45;
  }
  // programs: {name,size,packed,method,at} of the central directory; read(pos,n) -> DataView.
  async function isGame(programs,read) {
    if (programs.some(p => /\.com$/i.test(p.name) && p.size <= 65280 && !TOOL.test(p.name))) return true;
    const exe = programs.filter(p => /\.exe$/i.test(p.name) && p.size >= 64).sort((a,b) => TOOL.test(a.name)-TOOL.test(b.name) || b.size-a.size);
    for (const p of exe.slice(0,LOOKS)) {
      const head = await read(p.at,30);
      if (head.getUint32(0,true) !== 0x04034b50) continue;
      const from = p.at+30+head.getUint16(26,true)+head.getUint16(28,true);
      const v = await read(from,Math.min(p.packed,HEAD));
      const b = await start(new Uint8Array(v.buffer,v.byteOffset,v.byteLength),p.method);
      if (!b) return true;  // packed by a program of the DOS years
      if (b.length >= 2 && (b[0] === 0x4d && b[1] === 0x5a || b[0] === 0x5a && b[1] === 0x4d) && !windows(b)) return true;
    }
    return false;
  }
  // "Prince-of-Persia_DOS_EN.zip" -> "Prince of Persia"
  function title(name) {
    let t = String(name).replace(/\.(zip|dosz)$/i,'').replace(/[ _-]+(ms-?)?dos([ _-]+[a-z]{2,3}(-[a-z]{2})?)*$/i,'').replace(/_/g,' ');
    if (!/ /.test(t.trim())) t = t.replace(/-/g,' ');
    return t.replace(/\s+/g,' ').trim() || String(name);
  }
  // The game of one ZIP, in the form of the other computers' games (apple2-files.js).
  const game = file => ({system:'dos',name:file.name,title:title(file.name),count:1,disk:false,
    parts:[{file,ordinal:0,name:file.name,size:file.size}]});
  // Shared instruments stay outside the ZIP and out of the game's identity.
  function instrument(f) {
    if (/\.sf2$/i.test(f.name) && f.size >= 12 && f.size < 0x80000000) return 'gm';
    const m = /^(mt|cm)[-_ ]?32(l)?[-_ ]?(control|pcm)\.rom$/i.exec(f.name);
    if (!m) return '';
    const pcm = m[3].toLowerCase() === 'pcm', cm = m[1].toLowerCase() === 'cm';
    return (pcm ? f.size === (cm ? 1048576 : 524288) : [65536,131072].includes(f.size)) ?
      (cm ? 'cm' : 'mt')+(pcm ? 'Pcm' : 'Control') : '';
  }
  function music(files) {
    const first = key => files.find(f => instrument(f) === key);
    const pair = k => first(k+'Control') && first(k+'Pcm');
    return {gm:first('gm'),control:pair('mt') && first('mtControl'),pcm:pair('mt'),
      cmControl:pair('cm') && first('cmControl'),cmPcm:pair('cm')};
  }
  async function instruments(files) {
    const good = [];
    for (const f of files) {
      const kind = instrument(f);
      if (!kind) continue;
      if (kind === 'gm') {
        try {
          const h = new Uint8Array(await f.slice(0,12).arrayBuffer());
          if (String.fromCharCode(...h.slice(0,4),...h.slice(8,12)) !== 'RIFFsfbk') continue;
        } catch { continue; }
      }
      good.push(f);
    }
    return Object.values(music(good)).filter(Boolean).map(file => ({file,disk:false}));
  }
  const api = Object.freeze({instrument,instruments,music,isGame,windows,start,title,game,program:name => PROGRAM.test(name),file:name => FILE.test(name)});
  if (typeof module === 'object' && module.exports) module.exports = api;
  else globalThis.RetroDosFiles = api;
})();
