(() => {
  'use strict';
  // RetroMsxFiles: the MSX games among the files of a folder (2026-12-20), used by the app (what is a
  // game, which files belong together) and by the engine app (what each handed file is). A cartridge is
  // .rom/.mx1/.mx2, a disk .dsk/.di1/.di2, loose or one to a ZIP. The discs of one game are one entry,
  // and so are the many dumps of the same game ([a1], [cr], [h] ...): the cleanest is played.
  // The computer's own ROMs are known by how they begin; they are never shown as games.
  const FILE = /\.(rom|mx1|mx2|dsk|di1|di2)$/i, DISK = /\.(dsk|di1|di2)$/i;
  const HEAD = 48, MAX_DISKS = 20;
  const stop = signal => { if (signal?.aborted) throw new DOMException(T("검사를 멈췄습니다."),'AbortError'); };
  const isDisk = name => DISK.test(name);
  // Apple II disks are .dsk too: 35 tracks, 143,360 bytes, sometimes with 128 more.
  const fits = (name,size) => globalThis.RetroDosFiles?.instrument({name,size}) ? false : DISK.test(name) ? size >= 32768 && size <= 1572864 && size % 512 === 0 && size !== 143360 && size !== 819200
    : /\.(rom|mx1|mx2)$/i.test(name) && size >= 4096 && size <= 4194304 + 1024;
  // What a file that begins with b is in an MSX: a role, 'other' (a part of a computer, not used), or
  // null (a game).
  function part(b,size,name = '') {
    const at = (i,...v) => v.every((x,n) => b[i + n] === x);
    const text = (i,t) => at(i,...Array.from(t,c => c.charCodeAt(0)));
    if (size === 0x8000 && at(0,0xf3,0xc3) && at(6,0x98,0x98)) return ['msx1','msx2','msx2p'][b[0x2d]] ?? 'other';
    if (at(0,0x43,0x44) && (size === 0x4000 || size === 0x8000)) return b[2] === 0x36 ? 'sub2' : b[2] === 0x5a && b[4] === 0x31 ? 'sub2p' : 'other';
    if (size === 0x10000 && text(0x18,'PAC2OPLL')) return 'fmpac';
    if (size === 0x4000 && text(0x18,'APRLOPLL')) return 'music';
    if (at(0,0x41,0x42,0x6f,0x57)) return size === 0x4000 ? 'disk' : 'other';
    if (size === 0x8000 && at(0,0x41,0x42,0,0,0xab,0x41)) return 'kanjidriver';
    if ((size === 0x20000 || size === 0x40000) && b.slice(0,16).every(v => !v)) return /kanji/i.test(name) ? 'kanji' : /hangul/i.test(name) ? 'other' : null;
    return null;
  }
  // Hardware identifiers from blueMSX's public msxsysromdb.xml. No name or game in this lookup.
  async function identify(b,size,name,whole) {
    const role = part(b,size,name);
    if (role || !globalThis.crypto?.subtle || ![0x4000,0x8000,0x10000,0x20000,0x200000].includes(size)) return role;
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-1',await whole()));
    const id = Array.from(hash,n => n.toString(16).padStart(2,'0')).join('');
    // Only the catalogued Game Master 2 original and stand-alone MSX-DOS 2.2 cartridges.
    if (size === 0x20000 && id === '5c00f9e3a48411e08fac89b1dfdd2a6e95853919') return 'gm2';
    if (size === 0x10000 && ['c36c9e0f96738a340381e23b4f97245388801a46','ac26be7fc8386d12ed6a3de4f05fd462967599a8',
      '9155145d3e8522daf33f821f1ab68ce165960c1a','6dcf76a0076f8c7f025979d7d060367fb5ed56bc','42f4e3360eb134857b0efa82c1abedf342680124'].includes(id)) return 'dos2';
    if (size === 0x200000 && id === '32760893ce06dbe3930627755ba065cc3d8ec6ca') return 'moon';
    if (size <= 0x8000 && ['f081a884505af9a1080b2b57e86b6da93b784301','c7463e1fd0433c5d41b70670d6c10fd781b66426'].includes(id)) return 'audio';
    return null;
  }
  // The controller a disk ROM is for: where it looks for it.
  function driveOf(b) {
    let national = 0, philips = 0, panasonic = 0;
    for (let i = 0; i + 1 < b.length; i++) {
      if (b[i + 1] !== 0x7f) continue;
      if (b[i] >= 0xb8 && b[i] <= 0xbc) national++;
      else if (b[i] === 0xfc || b[i] === 0xfd || b[i] === 0xff) philips++;
      else if (b[i] === 0xfa || b[i] === 0xfb) panasonic++;
    }
    return national > 8 ? 'disk-national' : philips > 4 ? 'disk-philips' : panasonic > 8 ? 'disk-panasonic' : null;
  }
  // "Name (1988)(Maker)(Disk 1 of 2)[a]" -> {key,title,n,rank,mark}
  const NUMBER = /[([]\s*(?:game|program|system|scenario|data|user|opening)?\s*(?:dis[ck]|디스크|ディスク)\s*(0?[1-9]\d?|[a-j](?![a-z]))\b[^)\]]*[)\]]/i;
  const PLAIN = /[\s_.-]+(?:dis[ck]|디스크|ディスク)\s*[-_#]?\s*(0?[1-9]\d?|[a-j](?![a-z]))$/i;
  // TOSEC tells right after the number what the disk holds: "(Disk 2 of 2)(Data Disk)". That is no part of the
  // game's name; a country or language there is.
  const HOLDS = /^\((?![A-Z]{2}(?:-[A-Z]{2})*\)|\d{4})[^()]*\)/;
  // The disk to save on comes without a number and goes behind the others.
  const SPARE = /\(\s*(?:user|save|player)\s+dis[ck]\s*\)/i, LAST = 99;
  const MARK = /\[(a|b|cr|f|h|m|o|p|t|u|v)\d*(?:\s[^\]]*)?\]/gi;
  const RANK = {a:1,f:1,cr:2,p:2,t:3,m:3,h:3,o:4,u:5,b:6,v:7};
  // What the dump is worth, and the name without that. Also used by apple2-files.js.
  function marks(name) {
    let rank = 0;
    const all = [], text = name.replace(MARK,(whole,k) => { rank = Math.max(rank,RANK[k.toLowerCase()]); all.push(whole.toLowerCase()); return ' '; });
    return {text,rank:rank + Math.min(0.9,all.length / 10),mark:all.sort().join('')};
  }
  // In a ZIP of one game the files are often called "disk1.dsk" or "side a.dsk" only: the ZIP tells then.
  const EMPTY = /^(?:(?:game|image|disk|disc|dsk|side|boot|program|data|rom|[a-h]|\d{1,2})[\s._-]*)+$/i;
  function calls(p) {
    const own = p.name.replace(/\.[^.]*$/,''), zip = p.ordinal && p.file?.name;
    if (!zip || !EMPTY.test(own) && !EMPTY.test(own.replace(/([a-z])(\d)/gi,'$1 $2'))) return p.name;
    return zip.replace(/\.zip$/i,'')+(/dis[ck]|side/i.test(zip) ? '' : ' - '+own.replace(/^(\d{1,2}|[a-h])$/i,'Disk $1').replace(/\b(dis[ck]|side)(\d)/i,'$1 $2'))+p.name.slice(own.length);
  }
  function nameOf(file) {
    let name = file.replace(/\.[^.]*$/,'').replace(/_/g,' '), n = 0;
    const m = NUMBER.exec(name) || PLAIN.exec(name), spare = !m && SPARE.exec(name);
    if (m) {
      n = /\d/.test(m[1]) ? +m[1] : m[1].toLowerCase().charCodeAt(0) - 96;
      name = name.slice(0,m.index) + ' ' + name.slice(m.index + m[0].length).replace(HOLDS,'');
    } else if (spare) {
      n = LAST;
      name = name.replace(spare[0],' ');
    }
    const {text,rank,mark} = marks(name);
    name = text;
    name = name.replace(/\s+/g,' ').replace(/\s+(?=[([])/g,' ').trim();
    const title = name.replace(/\s*[([][^)\]]*[)\]]/g,'').trim();
    return {key:name.toLowerCase(),title:title || name,n,rank,mark};
  }
  // What tells the disks of one game apart, for a list that already counts them.
  function labels(files) {
    const names = files.map(n => n.replace(/\.[^.]*$/,'').replace(/_/g,' ')), bare = t => t.replace(/^[([\s]+|[)\]\s]+$/g,'');
    const told = names.map(n => {
      const m = NUMBER.exec(n), holds = m ? HOLDS.exec(n.slice(m.index + m[0].length)) : SPARE.exec(n);
      return holds ? bare(holds[0]) : m && !/^[([]\s*(?:dis[ck]|디스크|ディスク)/i.test(m[0]) ? bare(m[0]) : '';
    });
    return told.some(Boolean) || new Set(files.map(n => nameOf(n).key)).size === 1 ? told : names;
  }
  // Names that tell no disk but differ in their last letter only: "name-a" and "name-b", "game1a" and
  // "game1b". Files of one ZIP may differ in a last digit too; elsewhere that is the next game ("Zork 2").
  function siblings(list) {
    const bases = new Map();
    for (const x of list) {
      if (x.n || x.word) continue;
      const bare = x.part.name.replace(/\.[^.]*$/,'').toLowerCase().replace(/[\s_]+/g,' ').replace(/\[[^\]]*\]|\([^)]*\)/g,'').trim();
      const m = /^(.*?[a-z0-9].*?)[ .-]?([1-9]|[a-h])$/.exec(bare);
      if (!m || /[1-9]/.test(m[2]) && !(x.part.ordinal && x.part.file)) continue;
      // "name a": a letter after a letter needs no sign only when its twin is there.
      const digit = /\d/.test(m[2]), where = digit ? x.part.file : null, key = m[1]+(digit ? '|1' : '|a');
      if (!bases.has(key)) bases.set(key,[]);
      bases.get(key).push({x,where,n:digit ? +m[2] : m[2].charCodeAt(0)-96,base:m[1]});
    }
    for (const all of bases.values()) for (const where of new Set(all.map(v => v.where))) {
      const set = all.filter(v => v.where === where), numbers = new Set(set.map(v => v.n));
      if (set.length < 2 || numbers.size !== set.length || !Array.from({length:set.length},(_,i) => i+1).every(n => numbers.has(n))) continue;
      const size = set[0].x.part.size;
      if (set.some(v => v.x.part.size !== size && !/woz$/i.test(v.x.part.name))) continue;
      const title = set[0].x.title.replace(/[\s.-]*[a-h1-9]$/i,'') || set[0].x.title;
      for (const v of set) Object.assign(v.x,{key:'set|'+v.base+'|'+v.x.key.replace(/^[^([]*/,''),title,n:v.n});
    }
  }
  // parts: {file,ordinal (0 = the file itself),name,size} of games -> games in the same order:
  // {title,name,parts,disk,count,others}. others: how many more dumps of it there are.
  function group(parts) {
    const games = new Map();
    const list = parts.map(p => ({...nameOf(calls(p)),part:p}));
    siblings(list.filter(x => isDisk(x.part.name)));
    for (const x of list) {
      const disk = isDisk(x.part.name);
      // A sound tag describes a cartridge variant. Keep region, year and product code.
      if (!disk && /\[scc\]/i.test(x.key)) {
        x.key = x.key.replace(/\[scc\]/gi,'');
        x.rank += .25;
        x.mark += '[scc]';
      }
      const key = disk ? 'd|' + x.key : 'r|' + x.key.replace(/\s+(?=\[[a-z]+-?\d+\])/gi,'').trim();
      if (!games.has(key)) games.set(key,{disk,title:x.title,all:[]});
      games.get(key).all.push(x);
    }
    return Array.from(games.values(),g => {
      // Discs of one dump stay together; a disc it lacks comes from the next best one.
      const dumps = new Map();
      for (const x of g.all) dumps.has(x.mark) ? dumps.get(x.mark).push(x) : dumps.set(x.mark,[x]);
      // A worker may finish two archives in either order. Break equal-rank
      // ties by the same source name and member ordinal on both platforms.
      const bySource=(a,b)=>{
        const x=a.part.file?.name||a.part.name,y=b.part.file?.name||b.part.name;
        return x<y?-1:x>y?1:(a.part.ordinal||0)-(b.part.ordinal||0)
      };
      for(const dump of dumps.values())dump.sort(bySource);
      const numbers = new Set(g.all.map(x => x.n));
      const order = [...dumps.values()].sort((a,b) => {
        const have = d => new Set(d.map(x => x.n)).size;
        return (have(b) === numbers.size) - (have(a) === numbers.size) || a[0].rank - b[0].rank || have(b) - have(a) || bySource(a[0],b[0]);
      });
      const set = new Map();
      for (const dump of order) for (const x of dump) if (!set.has(x.n)) set.set(x.n,x);
      // A clean standalone release beats a numbered alternate dump. With
      // equal quality keep the full numbered set, never append its later
      // disks to a different standalone release.
      if (g.disk && set.has(0) && set.has(1)) {
        const single = g.all.filter(x => !x.n).sort((a,b) => a.rank - b.rank || bySource(a,b))[0];
        if (single.rank < set.get(1).rank) {
          set.clear();
          set.set(0,single);
        }
      }
      // A disk without a number beside numbered ones is the first, unless there is a first.
      if (set.has(0) && set.size > 1) { if (!set.has(1)) set.set(1,set.get(0)); set.delete(0); }
      const chosen = [...set].sort((a,b) => a[0] - b[0]).slice(0,MAX_DISKS).map(([,x]) => x.part);
      return {system:'msx',title:g.title,name:chosen[0].name,parts:chosen,disk:g.disk,...generation(chosen),count:chosen.length,others:Math.max(0,g.all.length - chosen.length)};
    });
  }
  // The MSX a name tells: 1 MSX, 2 MSX2, 3 MSX2+, 4 turbo R, 0 nothing. GameTree.java reads folder names the same way.
  const told = t => /turbo[\s_-]?r\b/i.test(t) ? 4 : /msx[\s_-]?(2|ii)[\s_-]?(\+|plus)/i.test(t) ? 3 : /msx[\s_-]?(2(?!\d)|ii(?![a-z0-9]))|\.mx2$/i.test(t) ? 2 : /msx[\s_-]?1(?!\d)|\.mx1$/i.test(t) ? 1 : 0;
  const generation = parts => ({gen:Math.max(0,...parts.map(p => told(p.name) || told(p.file?.name || ''))),
    genAt:Math.max(0,...parts.map(p => p.file?.msx ?? told((p.file?.webkitRelativePath || '').replace(/[^/]*$/,''))))});
  const place = f => f.folder ?? (f.webkitRelativePath || '').replace(/[^/]*$/,'');
  // Disks that start on one kind of MSX only, or on one that is put together in one way, as tried one by one: CRC-32 of
  // the first disk. First the kind of MSX; c: the drive is a cartridge, i: it is inside; r: the part of slot 3 the
  // memory is in; t: with the memory taken that a second drive needs. A disk can be in here for two kinds of MSX: a
  // turbo R first, and the one that does where there is no turbo R.
  const tried = {
    1:'316a9e0d 5dd7f8a8',
    2:'1850c313 4c668122 50649ed6 770b8c8f 9df875c0 9f0e3b42 9f2e4019 aa9b895f ccf70bfb d0765a9b',
    4:'07a4a7ef 09c578bb 126399dc 1c8f1d96 3d3e50b0 5adff71b 5d4538bb 5d7c7d25 6074f52f 6375eeb9 6c09d054 a25d21ae ebe9ca53',
    '1c':'18458fb3 60fed079 7f4793cb da65e4bb',
    '1i':'3a12b1ec 6375eeb9 884c0ac1',
    '2c':'20e4a644 4c7b1874 5e4f33fe 986aa8ff',
    '2cr1':'217cd70b 30942fce 43375fc3 45ac34c3 829ee7a1 f224a7ed',
    '2cr2':'6c09d054',
    '2ir1':'61958d0d',
    '2ir1t':'126399dc',
    '2ir2':'2407ba88 9dc627f7',
    '2ir3':'8d8e8a0f',
    '2it':'176cd9da 1bfb9d05 502979e0 592333d5 718fa491 90559e83 96a82d93 b85eed47 cdc1bd0f e3c70bad ea4c93c5',
    '3cr1':'28547be7 31a70081 60014587 ae5aabf1 c39d3d6d f5bf6114',
    '3cr2':'76dd4fc0 b43d6530 bf794d91',
    '3cr3':'2b547aca ad5af13b cde03f47',
    '3ct':'02c44970 50340cdc a1ed05bb b6f19c38 d31746c8 ef54465f f091884c f8b5344f',
    '3i':'1281d982 4bdf5d78 8df56d42 c3b7348d e9853df1 f26ea65a fa42e100',
    '3ir1':'63084e71'};
  function knownOf(b,can) {
    let crc = -1;
    for (let i = 0; i < b.length; i++) { crc ^= b[i]; for (let k = 0; k < 8; k++) crc = crc >>> 1 ^ (crc & 1 ? 0xedb88320 : 0); }
    const id = (~crc >>> 0).toString(16).padStart(8,'0');
    const [,kind,place,ram,two] = /^(\d)([ci]?)(?:r(\d))?(t?)$/.exec(Object.keys(tried).find(n => can.includes(+n[0]) && tried[n].includes(id)) || '0');
    return {kind:+kind,place,ram:ram && +ram,two:!!two};
  }
  // The computer for a game on disk. can: the kinds there are ROMs for (1 MSX, 2 MSX2, 3 MSX2+, 4 turbo R); told: the kind
  // its name, its folder or what is known of the game says; hand: the kind the player wants; need: the oldest that knows
  // the words of its programs. -> {machine (0: none will do), cartridge: the drive is in the first cartridge slot, ram,
  // two: as above, sure: 'g', 'd' = no other kind, not put together in another way}
  // Tried with 1,746 games: those for the first MSX start best on the newest one, with the drive as a cartridge as
  // they knew it (1,199 of 1,249; on an MSX with the drive inside 1,123). Those for MSX2 want an MSX2, the drive inside.
  function computerFor(b,{can,told = 0,hand = 0,need = 0}) {
    if (told > 4) told = 0;  // 5: nothing tells (msxGenOf in app.js)
    const {kind,place,ram,two} = knownOf(b,can), newer = Math.max(told,need);
    const machine = [hand,kind,...told === 4 ? [4,3] : newer === 3 ? [3,4] : told === 2 ? [2,3,4] : newer === 2 ? [3,2,4] : [3,2,1,4]].find(n => n && can.includes(n)) || 0;
    return {machine,cartridge:machine < 4 && (place ? place === 'c' : Math.max(hand || told,need) < 2),ram,two,
      sure:(machine && (machine === hand || machine === kind) ? 'g' : '') + (place || ram >= 0 ? 'd' : '')};
  }
  // The files of a disk's first folder: NAME.EXT -> bytes.
  function filesOf(b) {
    const w = at => b[at] | b[at+1] << 8, out = new Map();
    // Many disks of games keep nothing true in the first sector; the first byte of the table tells the kind then.
    let [cluster,reserved,tables,entries,size] = [b[13],w(14),b[16],w(17),w(22)];
    if (b.length < 0x5000 || w(11) !== 512 || ![1,2,4].includes(cluster) || reserved !== 1 || tables !== 2 || ![64,112,224].includes(entries) || size < 1 || size > 9) {
      size = {0xf8:2,0xf9:3,0xfa:1,0xfb:2,0xfc:2,0xfd:2}[b[512]];
      if (!size) return out;
      [cluster,reserved,tables,entries] = [2,1,2,112];
    }
    const table = reserved * 512, root = table + tables * size * 512, data = root + entries * 32;
    for (let at = root; at < data && b[at]; at += 32) {
      if (b[at] === 0xe5 || b[at+11] & 0x18) continue;
      const text = (from,n) => String.fromCharCode(...b.subarray(from,from+n)).trimEnd(), length = w(at+28) + w(at+30) * 65536;
      if (length > b.length) continue;
      const got = new Uint8Array(length);
      for (let n = w(at+26), done = 0, i = 0; done < length && n > 1 && n < 0xff0 && i < 4096; i++) {
        const from = data + (n - 2) * cluster * 512;
        got.set(b.subarray(from,Math.min(from + cluster * 512,from + length - done)),done);
        done += cluster * 512;
        const k = table + (n * 3 >> 1);
        n = n & 1 ? w(k) >> 4 : w(k) & 0xfff;
      }
      out.set(text(at,8).toUpperCase() + '.' + text(at+8,3).toUpperCase(),got);
    }
    return out;
  }
  // The oldest MSX that knows all words of a BASIC program (0: any), and the names in its texts. wide: it asks for more
  // than 32 characters in a line before it chooses a screen, which only the MSX of other countries than Japan start with.
  function basicOf(b) {
    let need = 0, screen = false, wide = false; const names = [], at = n => { need = Math.max(need,n); };
    if (b[0] !== 0xff) {  // kept as a text
      const t = String.fromCharCode(...b.subarray(0,32768)).replace(/"([^"\r\n]*)"?/g,(_,n) => { names.push(n); return '""'; }).replace(/(\bREM\b|').*/gi,'');
      for (const [,n] of t.matchAll(/SCREEN\s*(\d+)/gi)) at(+n > 8 && +n < 13 ? 3 : +n > 3 && +n < 9 ? 2 : 0);
      screen = /SCREEN/i.test(t); wide = /WIDTH\s*(3[3-9]|40)\b/i.test(t.split(/SCREEN/i)[0]);
      if (/WIDTH\s*(4[1-9]|[5-8]\d)\b|SET\s*(PAGE|ADJUST|BEEP|VIDEO|TITLE|PROMPT)|COPY\s*\(|COLOR\s*(=|SPRITE)|(CALL\s*|_)(MUSIC|KANJI)/i.test(t)) at(2);
      return {need,names,screen,wide};
    }
    const skip = k => { while (b[k] === 32) k++; return k; };
    const number = k => b[k] >= 0x11 && b[k] <= 0x1a ? b[k] - 0x11 : b[k] === 0x0f ? b[k+1] : b[k] === 0x1c || b[k] === 0x0c ? b[k+1] | b[k+2] << 8 : -1;
    const word = (k,t) => [...t].every((c,i) => (b[k+i] & 0xdf) === c.charCodeAt(0));
    for (let line = 1; line + 4 < b.length && (b[line] || b[line+1]);) {
      let k = line + 4;
      while (k < b.length && b[k]) {
        const c = b[k], next = skip(k + 1), n = number(next);
        if (c === 0x22) { let e = k + 1; while (b[e] && b[e] !== 0x22) e++; names.push(String.fromCharCode(...b.subarray(k+1,e))); k = b[e] ? e + 1 : e; continue; }
        if (c === 0x8f || c === 0x84) { while (b[k] && (c === 0x8f || b[k] !== 0x3a)) k++; continue; }  // REM, DATA
        if (c === 0xc5) { at(n > 9 && n < 13 ? 3 : n > 3 && n < 9 ? 2 : 0); screen = true; }  // SCREEN
        else if (c === 0xa0) { at(n > 40 && n < 81 ? 2 : 0); wide ||= !screen && n > 32 && n < 41; }  // WIDTH
        else if (c === 0xd2) at(word(next,'SCROLL') ? 3 : ['PAGE','ADJUST','VIDEO','TITLE','PROMPT','PASSWORD'].some(t => word(next,t)) || b[next] === 0xc0 ? 2 : 0);  // SET
        else if (c === 0xd6) at(b[next] === 0x28 ? 2 : 0);  // COPY of a picture
        else if (c === 0xbd) at(b[next] === 0xef || b[next] === 0xc7 ? 2 : 0);  // COLOR=, COLOR SPRITE
        else if (c === 0xc8 && b[next] === 0x28) { const v = number(skip(next + 1)); at(v > 25 && v < 29 ? 3 : v > 8 && v < 25 ? 2 : 0); }  // VDP(
        else if ((c === 0xca || c === 0x5f) && (word(next,'MUSIC') || word(next,'KANJI'))) at(2);
        k += c === 0x0b || c === 0x0c || c === 0x0d || c === 0x0e || c === 0x1c || c === 0xff ? (c === 0xff ? 2 : 3) : c === 0x0f ? 2 : c === 0x1d ? 5 : c === 0x1f ? 9 : 1;
      }
      line = k + 1;
    }
    return {need,names,screen,wide};
  }
  // What the programs in BASIC of a disk ask for: those it starts with, one after another.
  function needOf(b) {
    const files = filesOf(b), first = files.has('AUTOEXEC.BAS') ? ['AUTOEXEC.BAS'] : [...files.keys()].filter(n => n.endsWith('.BAS')).slice(0,8), seen = new Set();
    let need = 0, screen = false, wide = false;
    for (const name of first) {
      if (seen.has(name) || seen.size > 24) continue;
      seen.add(name);
      const p = basicOf(files.get(name));
      need = Math.max(need,p.need); wide ||= !screen && p.wide; screen ||= p.screen;
      for (const t of p.names) {
        const m = /^(?:[A-H]:)?([^.:]{1,8})(?:\.(\w{1,3}))?$/i.exec(t.trim());
        const next = m && [m[1].trim() + '.' + (m[2] || 'BAS'),m[1].trim() + '.'].map(v => v.toUpperCase()).find(v => files.has(v));
        if (next && (next.endsWith('.BAS') || next.endsWith('.') || files.get(next)[0] === 0xff)) first.push(next);
      }
    }
    return {need,wide};
  }
  // Loose files -> {parts, system}. system: [{role,file,japan}] of the computer's ROMs.
  async function find(files,{signal,onProgress,memory} = {}) {
    const all = Array.from(files).filter(f => FILE.test(f.name) && fits(f.name,f.size));
    const role = new Map(), folders = new Map(), fingerprints = new Map();
    const look = all.filter(f => !isDisk(f.name));
    const plain = new Set();  // .rom files that do not begin as an MSX cartridge
    let next = 0;
    const lane = async () => {
      while (next < look.length) {
        stop(signal);
        const f = look[next++];
        if (next % 64 === 0) onProgress?.({phase:'list',loaded:next,total:look.length});
        const old = memory?.told('msx2',f);
        if (old) { if(old.sha1)fingerprints.set(f,old.sha1); if (old.role) role.set(f,old.role); if (old.plain) plain.add(f); continue; }
        try {
          let full; const whole=()=>full??=f.slice(0,f.size).arrayBuffer();
          const b = new Uint8Array(await f.slice(0,HEAD).arrayBuffer()), what = [0x2000,0x4000,0x8000,0x10000,0x20000,0x40000,0x200000].includes(f.size) ? await identify(b,f.size,f.name,whole) : null;
          if(!what && f.size<=2097152 && globalThis.crypto?.subtle){
            const sha=await crypto.subtle.digest('SHA-1',await whole());
            fingerprints.set(f,Array.from(new Uint8Array(sha),v=>v.toString(16).padStart(2,'0')).join(''));
          }
          const cartridge = b => b[0] === 0x41 && b[1] === 0x42;
          if (!what && /\.rom$/i.test(f.name) && !cartridge(b) && !(f.size >= 0x4010 && cartridge(new Uint8Array(await f.slice(0x4000,0x4002).arrayBuffer())))) plain.add(f);
          if (what) role.set(f,{role:what,japan:what.startsWith('msx') ? (b[0x2b] & 15) === 0 && b[4] === (what === 'msx1' ? 0xbf : b[4]) && !/kr|kor/i.test(f.name) : b[6] === 0xd5,
            drive:what === 'disk' ? driveOf(new Uint8Array(await f.slice(0,f.size).arrayBuffer())) : undefined});
          memory?.tell('msx2',f,{role:role.get(f),plain:plain.has(f),sha1:fingerprints.get(f)});
        } catch { stop(signal); }
      }
    };
    await Promise.all(Array.from({length:6},lane));
    stop(signal);
    // A folder that is mostly parts of computers holds no games: its other ROMs are parts as well.
    // (A small folder is handed over without saying which folder a file is in.)
    for (const f of all) if (!isDisk(f.name)) {
      const k = place(f), c = folders.get(k) || {parts:0,all:0,plain:0};
      c.all++;
      if (plain.has(f)) c.plain++;
      if (role.has(f)) c.parts++;
      folders.set(k,c);
    }
    const computer = f => { const c = folders.get(place(f)); return place(f) !== '' && !!c && c.parts >= 3 && c.parts * 4 >= c.all; };
    // A few early cartridges begin otherwise; in a folder of others they are games, elsewhere another machine's ROMs.
    const stranger = f => plain.has(f) && folders.get(place(f)).plain * 2 > folders.get(place(f)).all;
    return {system:[...role].filter(([,w]) => w.role !== 'other').map(([file,w]) => ({...w,file})),
      parts:all.filter(f => ['gm2','dos2'].includes(role.get(f)?.role) || !role.has(f) && (isDisk(f.name) || !computer(f) && !stranger(f))).map(file => ({file,ordinal:0,name:file.name,size:file.size,sha1:fingerprints.get(file)}))};
  }
  // One of each kind for the engine app, the Japanese ones first: most games were made for them.
  function choose(system) {
    const out = [], stem = s => s.file.name.toLowerCase().replace(/\.[^.]*$/,'');
    const of = role => system.filter(s => s.role === role).sort((a,b) => b.japan - a.japan || stem(a).length - stem(b).length || (stem(a) < stem(b) ? -1 : 1));
    for (const [main,sub] of [['msx2p','sub2p'],['msx2','sub2']]) {
      const pair = of(main).flatMap(m => of(sub).map(s => ({m,s,fit:(stem(s).startsWith(stem(m)) ? 2 : 0) + (m.japan === s.japan ? 1 : 0)})))
        .sort((a,b) => b.m.japan - a.m.japan || b.fit - a.fit)[0];
      if (pair) out.push(pair.m,pair.s);
    }
    for (const role of ['msx1','kanjidriver','kanji','music','fmpac','moon','audio','gm2','dos2']) out.push(...of(role).slice(0,1));
    // Others for disks that begin with 40 characters in a line. Only the Windows program takes them, and looks which is one.
    const first = out.find(s => s.role === 'msx1');
    out.push(...of('msx1').filter(s => s !== first).slice(0,8).map(s => ({...s,wide:true})));
    // The disk ROM of a drive the engine app knows.
    out.push(...['disk-panasonic','disk-philips','disk-national'].flatMap(d => of('disk').filter(s => s.drive === d)).slice(0,1));
    return out.map(s => ({file:s.file,disk:s.role === 'disk',...(s.wide && {wide:true})}));
  }
  // The members of a ZIP that are one game with member n (0 = the first that is a game), as the list grouped them: file is that ZIP.
  function members(list,ordinal,file = {}) {
    const own = list.filter(m => FILE.test(m.name) && fits(m.name,m.size));
    const first = own.find(m => m.ordinal === ordinal) ?? own[0];
    if (!first || !isDisk(first.name)) return first ? [first] : [];
    const set = group(own.filter(m => isDisk(m.name)).map(m => ({...m,file}))).find(g => g.parts.some(p => p.ordinal === first.ordinal));
    return set ? set.parts.map(p => own.find(m => m.ordinal === p.ordinal)) : [first];
  }
  // Reject a blank first medium only. An unformatted data/save disk can be
  // valid later in the set. Non-DOS boot loaders need not have a FAT.
  function blankDisk(bytes) {
    if (!bytes.length || bytes.every(v => v === bytes[0])) return true;
    const v = new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
    if (bytes.length < 512 || v.getUint16(11,true) !== 512 || !bytes[16]) return false;
    const start = 512 * (v.getUint16(14,true) + bytes[16] * v.getUint16(22,true));
    const end = start + v.getUint16(17,true) * 32;
    if (start < 512 || end <= start || end >= bytes.length) return false;
    for (let at = start; at < end && bytes[at]; at += 32)
      if (bytes[at] !== 0xe5 && !(bytes[at+11] & 8)) return false;
    return bytes.subarray(end).every(x => x === bytes[end]);
  }
  const api = Object.freeze({find,choose,group,blankDisk,members,part,identify,driveOf,nameOf,labels,calls,marks,siblings,isDisk,fits,computerFor,needOf,HEAD,file:name => FILE.test(name)});
  if (typeof module === 'object' && module.exports) module.exports = api;
  else globalThis.RetroMsxFiles = api;
})();
