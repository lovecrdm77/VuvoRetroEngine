(() => {
  'use strict';
  // RetroAppleFiles: the Apple II games among the files of a folder (2026-12-20), with the calls of
  // msx-files.js, whose word list for dumps it shares. A game is one or more 5.25" disks (.woz .dsk .do
  // .po .nib .2mg), loose or in ZIPs. The computer's own ROMs are known by their bytes, never shown.
  const FILE = /\.(woz|dsk|do|po|nib|2mg|rom|bin)$/i, DISK = /\.(woz|dsk|do|po|nib|2mg)$/i;
  const KINDS = ['dsk','do','po','nib','woz','2mg'];  // apple2/files.cpp
  const HEAD = 48, TAIL = 4096, MAX_DISKS = 16, SECTORS = 143360;
  const stop = signal => { if (signal?.aborted) throw new DOMException(T("검사를 멈췄습니다."),'AbortError'); };
  const isDisk = name => DISK.test(name);
  const ROMS = new Set([256,2048,4096,12288,16384]);
  // 3.5" disks and hard disks are larger and need another drive. A .woz of one is told by its header.
  const fits = (name,size) => /\.woz$/i.test(name) ? size > 1536 && size <= 1048576 : /\.nib$/i.test(name) ? size === 232960 || size === 223440 :
    /\.2mg$/i.test(name) ? size >= SECTORS+64 && size < SECTORS+4096 : isDisk(name) ? size === SECTORS : /\.(rom|bin)$/i.test(name) && ROMS.has(size);
  // The role of a file of the computer in the core's block (media.h), or null.
  const hex = (b,at,n) => Array.from(b.subarray(at,at+n),v => v.toString(16).padStart(2,'0')).join('');
  function part(b) {
    const n = b.length, id = b[n-0x44d], more = b[n-0x440];  // $FBB3 and $FBC0 name the machine
    if (n === 256) return hex(b,0,6) === 'a220a000a203' ? 'drive' : hex(b,0,6) === 'a220a000a903' ? 'drive13' : null;
    if (n === 12288) return hex(b,n-4,2) !== '62fa' && hex(b,n-4,2) !== '59ff' ? null : id === 0x38 ? 'ii' : id === 0xea ? 'plus' : null;
    if (n === 16384) return hex(b,n-4,2) === '62fa' && id === 6 ? more === 0xea ? 'iie' : more === 0xe0 ? 'enhanced' : null : null;
    if (n === 2048) return hex(b,8,8) === '00081422223e2222' ? 'letters2' : null;
    if (n === 4096) return hex(b,8,8) === '081422223e222200' ? 'lettersE' : null;
    return null;
  }
  // What a .woz tells about itself, from its end: {title,side,side_name,genre ...}, or null.
  function meta(b) {
    for (let i = b.length-8; i >= 0; i--) if (b[i] === 0x4d && hex(b,i,4) === '4d455441') {
      const n = b[i+4] | b[i+5] << 8 | b[i+6] << 16, out = {};
      if (i+8+n > b.length) continue;
      for (const line of new TextDecoder().decode(b.subarray(i+8,i+8+n)).split('\n')) {
        const at = line.indexOf('\t');
        if (at > 0) out[line.slice(0,at)] = line.slice(at+1).replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g,'').trim().slice(0,160);
      }
      return out.title ? out : null;
    }
    return null;
  }
  // "Name - Disk 2, Side B - Dungeon" -> {key,title,n,rank,mark}; n puts the sides in order. Files come
  // named in every way: "Name (1988)(Maker)(Disk 1 of 4 Side A)[cr]", "name_d1s2", "name s1", "Name (Side A)".
  const KIND = '(?:game|program|scenario|data|player|boot|master|play|system|story|utility|dungeon)';
  const DISC = new RegExp('[\\s,_.([-]*(?:\\b|_)(?:'+KIND+'\\s+)?dis[ck]\\s*[-_#]?\\s*(\\d{1,2}(?!\\d))?\\s*([a-h](?![a-z]))?(?:\\s*of\\s*\\d+)?(?:[\\s,_()-]*side\\s*[-_#]?\\s*([a-h]|\\d)(?![a-z0-9]))?(?![a-z])','i');
  const SIDE = /[\s,_.([-]*(?:\b|_)side\s*[-_#]?\s*([a-h]|\d)(?![a-z0-9])/i, SHORT = /[\s_.-]+d([1-9])[\s_.-]?s?([1-2a-b])?$/i, SHORTER = /[\s_.-]+s([1-8a-b])$/i;
  // One disk of several without a number: "Name - Boot", "name.master".
  const WORD = new RegExp('[\\s,_.([-]+('+KIND+'|characters?|town|castle|front|back)(?:\\s+(?:dis[ck]|side))?[\\s)\\]]*$','i');
  const FIRST = /\b(boot|program|master|front|system)\b/i;
  const value = v => !v ? 0 : /\d/.test(v) ? +v : v.toLowerCase().charCodeAt(0)-96;
  const tidy = s => s.replace(/\s+/g,' ').replace(/[([]\s*[)\]]/g,' ').replace(/^[\s,.)\]-]+|[\s,.([-]+$/g,'').trim();
  function nameOf(file) {
    const bare = file.replace(/\.[^.]*$/,''), {text,rank,mark} = globalThis.RetroMsxFiles.marks(bare.replace(/_/g,' '));
    let m, n = 0, rest = '', word = false;
    if ((m = DISC.exec(text)) && (m[1] || m[2] || m[3])) n = value(m[1])*10 + (m[1] ? value(m[2] || m[3]) : value(m[2])*10 + value(m[3]));
    else if ((m = SIDE.exec(text)) || (m = SHORTER.exec(text))) n = value(m[1]);
    else if ((m = SHORT.exec(text))) n = value(m[1])*10 + value(m[2]);
    else if ((m = WORD.exec(text))) { rest = m[1]; word = true; }
    let name = text;
    if (m && tidy(text.slice(0,m.index))) {
      // "(1983)(Maker)" after the number belongs to the name, the rest tells what is on the disk.
      const after = text.slice(m.index+m[0].length);
      name = text.slice(0,m.index)+' '+(after.match(/\([^)]*\)/g) || []).filter(x => !FIRST.test(x)).join('');
      if (!word) rest = after;
    } else { n = 0; rest = ''; word = false; }
    name = tidy(name) || text.trim();
    const title = tidy(name.replace(/[([][^)\]]*[)\]]/g,' '));
    return {key:name.toLowerCase(),title:title || name,n,word,boot:FIRST.test(rest) ? 0 : 1,rest:tidy(rest).toLowerCase(),rank,mark};
  }
  // The same from a .woz that tells it; its file names often do not (Ultima V: "... - Towne").
  function told(p) {
    const m = p.meta, side = m && /^Disk (\d+)(?:, Side ([A-H]))?$/i.exec(m.side || ''), name = nameOf(globalThis.RetroMsxFiles.calls(p));
    if (!side) return {...name,genre:m?.genre};
    return {...name,title:m.title+(m.subtitle ? ': '+m.subtitle : ''),key:'woz|'+[m.title,m.version].join('|').toLowerCase(),file:name.key,
      n:+side[1]*10 + value(side[2]),boot:1,rest:'',side:m.side_name || '',genre:m.genre};
  }
  // parts: {file,ordinal,name,size}. One entry for each game, its disks in order.
  function together(list) {
    const left = list.filter(x => !x.n && !x.file), bare = x => x.part.name.replace(/\.[^.]*$/,'').replace(/_/g,' '), low = x => bare(x).toLowerCase();
    // Beside "Name - Boot" every "Name - Anything" is a disk of it.
    const heads = new Map();
    for (const x of left) if (x.word && x.boot === 0) heads.set(x.key,x);
    for (const x of left) if (!x.word) {
      const m = /^(.*\S)\s+-\s+(\S[^-]*)$/.exec(low(x)), h = m && heads.get(tidy(m[1]));
      if (h) Object.assign(x,{key:h.key,title:h.title,rest:m[2],word:true});
    }
    // The disks of one ZIP whose names begin alike inside a word: "quest5prog", "quest5town".
    const zips = new Map();
    for (const x of left) if (!x.word && x.part.ordinal && x.part.file) zips.has(x.part.file) ? zips.get(x.part.file).push(x) : zips.set(x.part.file,[x]);
    for (const set of zips.values()) {
      if (set.length < 2 || set.length > MAX_DISKS) continue;
      let n = low(set[0]).length;
      for (const x of set) while (!low(x).startsWith(low(set[0]).slice(0,n))) n--;
      const head = low(set[0]).slice(0,n);
      if (n < 4 || /[a-z0-9] $/.test(head)) continue;
      const title = tidy(bare(set[0]).slice(0,n));
      for (const x of set) { const rest = tidy(low(x).slice(n)); Object.assign(x,{key:'zip|'+head,title,rest,boot:/boot|prog|main|master|start|sys/.test(rest) || !rest ? 0 : 1}); }
    }
  }
  function group(all) {
    const seen = new Set(), games = new Map(), parts = all.filter(p => { const k = p.name.toLowerCase()+'|'+p.size; return !p.size || !seen.has(k) && seen.add(k); });
    const add = (key,x) => games.has(key) ? games.get(key).all.push(x) : games.set(key,{title:x.title,genre:x.genre,all:[x]});
    const list = parts.map(p => ({...told(p),part:p}));
    globalThis.RetroMsxFiles.siblings(list);
    together(list);
    // "Name - Boot" alone is a game of that name; a word makes a set only with others of the name.
    const names = new Map();
    for (const x of list) names.set(x.key,(names.get(x.key) || 0)+1);
    for (const x of list) if (x.word && names.get(x.key) < 2) { const t = tidy(x.part.name.replace(/\.[^.]*$/,'').replace(/_/g,' ')); x.key = t.toLowerCase(); x.title = t; }
    for (const x of list) add(x.key,x);
    // Two games that tell the same (other years, other makers) are told apart by their file names.
    for (const [key,g] of [...games]) if (g.all[0].file && new Set(g.all.map(x => x.n)).size < g.all.length) {
      const sides = list => new Set(list.map(x => x.n)).size, files = new Map();
      for (const x of g.all) files.has(x.file) ? files.get(x.file).push(x) : files.set(x.file,[x]);
      if (Math.max(...[...files.values()].map(sides)) < sides(g.all)) continue;  // one game twice, under other names
      games.delete(key);
      for (const x of g.all) add(key+'|'+x.file,x);
    }
    return Array.from(games.values(),g => {
      // The same side twice: the cleanest, and an original (.woz) before a copy.
      const set = new Map(), copy = x => /\.woz$/i.test(x.part.name) ? 0 : 1;
      g.all.sort((a,b) => a.rank-b.rank || copy(a)-copy(b));
      for (const x of g.all) { const k = x.n+'|'+x.rest; if (!set.has(k)) set.set(k,x); }
      const chosen = [...set.values()].sort((a,b) => a.boot-b.boot || a.n-b.n || (a.rest < b.rest ? -1 : a.rest > b.rest ? 1 : 0)).slice(0,MAX_DISKS).map(x => x.part);
      return {system:'apple2',title:g.title,genre:g.genre,name:chosen[0].name,parts:chosen,disk:true,count:chosen.length,others:Math.max(0,g.all.length-chosen.length)};
    });
  }
  // Loose files -> {parts, system}. system: [{role,file}] of the computer's ROMs.
  async function find(files,{signal,onProgress,memory} = {}) {
    const all = Array.from(files).filter(f => FILE.test(f.name) && fits(f.name,f.size)), role = new Map(), large = new Set(), tells = new Map();
    const look = all.filter(f => !isDisk(f.name) || /\.woz$/i.test(f.name));
    let next = 0;
    const lane = async () => {
      while (next < look.length) {
        stop(signal);
        const f = look[next++];
        if (next % 64 === 0) onProgress?.({phase:'list',loaded:next,total:look.length});
        const old = memory?.told('apple2',f);
        if (old) { if (old.role) role.set(f,old.role); if (old.large) large.add(f); if (old.tells) tells.set(f,old.tells); continue; }
        try {
          if (isDisk(f.name)) {
            const b = new Uint8Array(await f.slice(0,HEAD).arrayBuffer());
            if (hex(b,0,3) !== '574f5a' || b[21] !== 1) large.add(f);  // "WOZ", and 1 = 5.25"
            else tells.set(f,meta(new Uint8Array(await f.slice(Math.max(0,f.size-TAIL),f.size).arrayBuffer())));
          } else {
            const what = part(new Uint8Array(await f.slice(0,f.size).arrayBuffer()));
            if (what) role.set(f,{role:what});
          }
          memory?.tell('apple2',f,{role:role.get(f),large:large.has(f),tells:tells.get(f)});
        } catch { stop(signal); }
      }
    };
    await Promise.all(Array.from({length:6},lane));
    stop(signal);
    return {system:[...role].map(([file,w]) => ({...w,file})),
      parts:all.filter(f => isDisk(f.name) && !large.has(f)).map(file => ({file,ordinal:0,name:file.name,size:file.size,meta:tells.get(file) || null}))};
  }
  // One of each for the engine app. disk: with these a game can start at all.
  function choose(system) {
    const one = role => system.find(s => s.role === role), have = (...r) => r.every(one);
    const ready = have('drive') && (have('lettersE') && (have('enhanced') || have('iie')) || have('letters2') && (have('plus') || have('ii')));
    return ['drive','drive13','enhanced','iie','plus','ii','lettersE','letters2'].map(one).filter(Boolean).map(s => ({file:s.file,disk:ready && s.role === 'drive'}));
  }
  // The disks of a ZIP that are one game with member n (0 = the first), as the list grouped them: file is that ZIP.
  function members(list,ordinal,file = {}) {
    const own = list.filter(m => isDisk(m.name) && fits(m.name,m.size));
    const first = own.find(m => m.ordinal === ordinal) ?? own[0];
    const set = first && group(own.map(m => ({...m,file}))).find(g => g.parts.some(p => p.ordinal === first.ordinal));
    return set ? set.parts.map(p => own.find(m => m.ordinal === p.ordinal)) : first ? [first] : [];
  }
  // For the list of disks in a game: "2 B · Dungeon", or '' when the name tells nothing.
  function label(name,bytes) {
    const x = told({name,meta:/\.woz$/i.test(name) ? meta(bytes.subarray(Math.max(0,bytes.length-TAIL))) : null}), m = x.n, on = x.side || (x.n || x.word ? x.rest : '');
    return [m >= 10 ? Math.floor(m/10)+(m%10 ? ' '+String.fromCharCode(64+m%10) : '') : m ? String.fromCharCode(64+m) : '',on.replace(/^(.)/,c => c.toUpperCase())].filter(Boolean).join(' · ').slice(0,40);
  }
  const kind = name => Math.max(0,KINDS.indexOf(name.replace(/^.*\./,'').toLowerCase()));
  const api = Object.freeze({find,choose,group,members,part,meta,nameOf,isDisk,fits,kind,label,HEAD,file:name => FILE.test(name)});
  if (typeof module === 'object' && module.exports) module.exports = api;
  else {
    globalThis.RetroAppleFiles = api;
    // The home computers whose games are more than one file, for the scan and for ZIPs. .rom files of the
    // Apple II are never games; inside a ZIP they are left alone.
    const M = globalThis.RetroMsxFiles, disk = (name,size) => isDisk(name) && (size === undefined || fits(name,size));
    globalThis.RetroComputers = Object.freeze({
      has:system => system === 'msx' || system === 'apple2' || system === 'dos',
      file:name => M.file(name) || isDisk(name) || /\.(dosz|sf2)$/i.test(name),
      loose:f => /\.sf2$/i.test(f.name) || M.file(f.name) || FILE.test(f.name) && fits(f.name,f.size),
      takes:(name,size) => M.file(name) && (size === undefined || M.fits(name,size)) || disk(name,size),
      disk:name => M.isDisk(name) || isDisk(name),
      // What the loose files are, and the computers' own ROMs. Read once; join() then makes the games of them
      // and of the parts found in ZIPs.
      async look(files,io) {
        const D = globalThis.RetroDosFiles, dos = D ? await D.instruments(files) : [];
        files = files.filter(f => !/\.sf2$/i.test(f.name) && !D?.instrument(f));
        const apple = await find(files,io), own = new Set([...apple.system,...apple.parts].map(x => x.file));
        return {dos,apple,msx:await M.find(files.filter(f => !own.has(f)),io)};
      },
      join({apple,msx,dos=[]},parts) {
        parts = parts.filter(p => !globalThis.RetroDosFiles?.instrument(p));
        const inZip = p => disk(p.name,p.size);
        return {games:M.group(msx.parts.concat(parts.filter(p => !inZip(p)))).concat(group(apple.parts.concat(parts.filter(inZip)))),
          system:{dos,msx:M.choose(msx.system),apple2:choose(apple.system)},used:dos.length+msx.parts.length+msx.system.length+apple.parts.length+apple.system.length};
      }
    });
  }
})();
