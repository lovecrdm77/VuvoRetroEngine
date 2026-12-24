(() => {
  'use strict';
  // Arcade ROM set recognition for the 'Arcade' (아케이드) player.
  // A set is identified by the actual size, CRC-32 and (when known) SHA-1 of
  // its members, compared with the known driver data of the engine builds in
  // the catalog. File names are hints only. One member is never a game.
  // Results hold no user file bytes, hashes or paths: only catalog names.
  const MiB = 1024 * 1024, maxFiles = 64, maxChoices = 64, maxBytes = 512 * MiB, maxRom = 128 * MiB, maxSets = 40000;
  const setName = /^[a-z0-9_]{1,16}$/, romName = /^[^\\/:\x00-\x1f\x7f]{1,255}$/, word = /^[a-z_]{1,16}$/;
  const hex = n => new RegExp('^[0-9a-f]{'+n+'}$');
  const isCrc = hex(8), isSha1 = hex(40);
  const statuses = ['good','imperfect','preliminary'];
  // What a phone or keyboard player has: one stick (or none) and up to six buttons.
  const plainControls = new Set(['joy','only_buttons']), maxButtons = 6;
  // Not a game to play (MAME's own control type for gambling machines).
  const notGameControls = new Set(['gambling']);
  function check(ok,message) {
    if (!ok) throw new Error(T("아케이드 목록 오류 · {0}", [message]));
  }
  const handles = new WeakMap();
  const key = (size,crc) => size+':'+crc;

  // Validate and freeze driver data produced from the engine builds.
  function catalog(data) {
    check(data && data.format === 1,T("형식"));
    const {engine,drivers,sets} = data;
    check(engine && typeof engine.name === 'string' && /^[0-9.]+[a-z0-9.-]*$/i.test(engine.version ?? ''),T("엔진 버전"));
    check(Array.isArray(drivers) && drivers.every(d => typeof d === 'string' && /^[a-z0-9_/.-]{1,64}$/.test(d)),T("기판 목록"));
    check(Array.isArray(sets) && sets.length <= maxSets,T("세트 목록"));
    const supported = new Set(drivers);
    // Engine bundles: which compiled build runs which drivers. Without them, one engine.
    const bundles = new Map(), bundleOf = new Map();
    for (const b of data.bundles ?? []) {
      check(setName.test(b?.name ?? '') && !bundles.has(b.name) && Array.isArray(b.drivers),T("엔진 묶음 · {0}", [b?.name]));
      for (const d of b.drivers) {
        check(supported.has(d) && !bundleOf.has(d),T("엔진 묶음 기판 · {0}", [d]));
        bundleOf.set(d,b.name);
      }
      bundles.set(b.name,Object.freeze(new Set(b.drivers)));
    }
    const byName = new Map();
    for (const s of sets) {
      check(setName.test(s?.name ?? '') && !byName.has(s.name),T("세트 이름 · {0}", [s?.name]));
      const kind = s.kind ?? 'game';
      check(['game','bios','device'].includes(kind),T("세트 종류 · {0}", [s.name]));
      check(typeof s.driver === 'string' && s.driver.length <= 64,T("기판 · {0}", [s.name]));
      check(statuses.includes(s.status ?? 'good') && (s.emulation === undefined || statuses.includes(s.emulation)),T("동작 상태 · {0}", [s.name]));
      // listxml driver savestate. Unknown means no save state is offered.
      check([undefined,'supported','unsupported'].includes(s.save),T("저장 지원 · {0}", [s.name]));
      check(s.bundle === undefined || (kind !== 'device' && bundleOf.get(s.driver) === s.bundle),T("엔진 묶음 · {0}", [s.name]));
      // A self-made sample runs as an existing machine of its driver; it is
      // recognised only by its own exact content, never by the machine's.
      check(s.machine === undefined || (kind === 'game' && setName.test(s.machine)),T("실행 기계 · {0}", [s.name]));
      check(s.sample === undefined || s.sample === true,T("시험 세트 · {0}", [s.name]));
      check(Array.isArray(s.roms) && s.roms.length <= 512,T("ROM 목록 · {0}", [s.name]));
      const names = new Set();
      const roms = s.roms.map(r => {
        check(romName.test(r?.name ?? '') && !names.has(r.name.toLowerCase()),T("ROM 이름 · {0}", [s.name]));
        names.add(r.name.toLowerCase());
        const nodump = r.status === 'nodump';
        check([undefined,'good','baddump','nodump'].includes(r.status),T("ROM 상태 · {0}", [r.name]));
        check(Number.isSafeInteger(r.size) && r.size > 0 && r.size <= maxRom,T("ROM 크기 · {0}", [r.name]));
        check(nodump ? r.crc === undefined && r.sha1 === undefined : isCrc.test(r.crc ?? ''),'CRC · '+r.name);
        check(r.sha1 === undefined || isSha1.test(r.sha1),'SHA1 · '+r.name);
        check(r.merge === undefined || romName.test(r.merge),'merge · '+r.name);
        return Object.freeze({name:r.name,size:r.size,crc:r.crc,sha1:r.sha1,merge:r.merge,
          optional:!!r.optional,nodump,baddump:r.status === 'baddump'});
      });
      const disks = (s.disks ?? []).map(d => {
        check(romName.test(d?.name ?? '') && (d.sha1 === undefined || isSha1.test(d.sha1)) &&
          [undefined,'good','baddump','nodump'].includes(d.status),T("디스크 · {0}", [s.name]));
        return Object.freeze({name:d.name,sha1:d.sha1,optional:!!d.optional,nodump:d.status === 'nodump'});
      });
      check(disks.length <= 16,T("디스크 · {0}", [s.name]));
      const input = s.input;
      check(input === undefined || (Number.isInteger(input.players) && input.players >= 0 && input.players <= 16 &&
        Number.isInteger(input.buttons) && input.buttons >= 0 && input.buttons <= 255 &&
        Array.isArray(input.controls) && input.controls.length <= 16 && input.controls.every(c => word.test(c))),T("입력 · {0}", [s.name]));
      const features = s.features ?? {};
      check(typeof features === 'object' && Object.keys(features).length <= 16 &&
        Object.entries(features).every(([k,v]) => word.test(k) && ['imperfect','unemulated'].includes(v)),T("기능 상태 · {0}", [s.name]));
      check(s.screens === undefined || (Number.isInteger(s.screens) && s.screens >= 0 && s.screens <= 16),T("화면 수 · {0}", [s.name]));
      const devices = s.devices ?? [];
      check(Array.isArray(devices) && devices.length <= 64 && devices.every(d => setName.test(d)),T("장치 · {0}", [s.name]));
      byName.set(s.name,{name:s.name,kind,
        title:String(s.description ?? s.name).slice(0,200),year:String(s.year ?? '').slice(0,8),
        manufacturer:String(s.manufacturer ?? '').slice(0,100),
        driver:s.driver,bundle:s.bundle ?? (bundles.size ? undefined : ''),status:s.status ?? 'good',
        emulation:s.emulation ?? s.status ?? 'good',save:s.save === 'supported',machine:s.machine ?? s.name,
        sample:!!s.sample,parent:s.parent,romof:s.romof,mechanical:!!s.mechanical,screens:s.screens ?? 1,
        input:input ? Object.freeze({players:input.players,buttons:input.buttons,controls:Object.freeze(input.controls.slice())}) : null,
        features:Object.freeze({...features}),devices:Object.freeze(devices.slice()),
        disks:Object.freeze(disks),roms:Object.freeze(roms)});
    }
    for (const s of byName.values()) {
      for (const ref of [s.parent,s.romof]) check(ref === undefined || byName.has(ref),T("상위 세트 · {0}", [s.name]));
      for (const d of s.devices) check(byName.get(d)?.kind === 'device',T("장치 세트 · {0}", [s.name]));
      const seen = new Set([s.name]);
      for (let p = s.romof; p; p = byName.get(p).romof) {
        check(!seen.has(p),T("순환 참조 · {0}", [s.name]));
        seen.add(p);
      }
      for (const r of s.roms) check(!r.merge || origin(byName,s,r),T("merge 대상 · {0}/{1}", [s.name, r.name]));
    }
    // Where each known ROM content is used, so a ZIP is matched only against the
    // sets it actually touches, not against the whole catalog.
    const index = new Map(), romNames = new Set(), sizes = new Set();
    for (const s of byName.values()) {
      const {blocks,cautions,controlNotes} = assess(s,byName,bundles,supported);
      s.blocks = Object.freeze(blocks); s.cautions = Object.freeze(cautions); s.controlNotes = Object.freeze(controlNotes);
      s.required = Object.freeze(s.roms.filter(required));
      for (const r of s.roms) {
        romNames.add(r.name.toLowerCase()); sizes.add(r.size);
        if (r.nodump) continue;
        const k = key(r.size,r.crc);
        if (!index.has(k)) index.set(k,[]);
        index.get(k).push(s);
      }
    }
    for (const s of byName.values()) Object.freeze(s);
    return Object.freeze({engine:Object.freeze({name:engine.name,version:engine.version}),
      supported,bundles,byName,sizes,romNames,index});
  }
  // The set in the romof chain that holds a merged ROM as its own.
  function origin(byName,s,rom) {
    let name = rom.merge;
    for (let p = s.romof; p; p = byName.get(p).romof) {
      const own = byName.get(p).roms.find(r => r.name === name);
      if (!own) continue;
      if (!own.merge) return byName.get(p);
      name = own.merge;
    }
    return null;
  }
  const required = r => !r.nodump && !r.optional;

  // Why a game cannot simply be played from MAME's own data (blocks), what to tell the
  // player about it (cautions), and which controls it needs beyond a stick and 6 buttons.
  function assess(s,byName,bundles,supported) {
    const blocks = [], cautions = [], controlNotes = [];
    if (s.kind !== 'game') return {blocks:['support-file'],cautions,controlNotes};
    const drivers = s.bundle ? bundles.get(s.bundle) : null;
    if (s.bundle === undefined || !supported.has(s.driver)) blocks.push('unsupported-board');
    const controls = s.input?.controls ?? [];
    if (s.mechanical || controls.some(c => notGameControls.has(c))) blocks.push('not-a-game');
    if (s.status === 'preliminary' || s.emulation === 'preliminary') blocks.push('not-working');
    // A parent or BIOS whose board is not in this game's engine: that engine cannot look
    // the parent up, so the game is not counted as playable until it is checked.
    if (drivers) {
      const chain = new Set([s.parent].filter(Boolean));
      for (let p = s.romof; p; p = byName.get(p).romof) chain.add(p);
      if ([...chain].some(p => !drivers.has(byName.get(p).driver))) blocks.push('unverified-parent');
    }
    // Every file it needs is another set's (a parent variant, a BIOS-only machine) or it has no
    // files at all: no ZIP can tell it apart, so it is never chosen or counted.
    if (!s.roms.some(r => required(r) && !r.merge)) blocks.push('no-own-files');
    if (s.disks.some(d => !d.optional)) blocks.push('needs-disk');
    // Files MAME itself has no good copy of. MAME starts without a "no dump" file (often a
    // logic chip it does not use) and with a known bad dump; the player is told, not stopped.
    // A required disk nobody has is different: the game cannot be confirmed at all.
    const needed = [...s.roms,...s.devices.flatMap(d => byName.get(d).roms)].filter(r => !r.optional);
    if (s.disks.some(d => !d.optional && d.nodump)) blocks.push('unverified-data');
    if (!s.input || !controls.length) controlNotes.push('unknown');
    for (const c of controls) if (!plainControls.has(c) && !notGameControls.has(c)) controlNotes.push(c);
    if ((s.input?.buttons ?? 0) > maxButtons) controlNotes.push('buttons:'+s.input.buttons);
    if (s.screens > 1) controlNotes.push('screens:'+s.screens);
    if (controlNotes.length) blocks.push('special-controls');
    if (s.status === 'imperfect' || s.emulation === 'imperfect') cautions.push('imperfect');
    for (const [k,v] of Object.entries(s.features)) cautions.push(k+'-'+v);
    if (needed.some(r => r.nodump)) cautions.push('nodump-files');
    if (needed.some(r => r.baddump)) cautions.push('baddump-files');
    if (!s.save) cautions.push('no-save');
    if (s.sample) cautions.push('test-program');
    return {blocks,cautions,controlNotes};
  }

  const same = (rom,m) => m.size === rom.size && m.crc === rom.crc && (!rom.sha1 || !m.sha1 || m.sha1 === rom.sha1);
  const conflict = (rom,m) => m.size === rom.size && m.crc === rom.crc && rom.sha1 && m.sha1 && m.sha1 !== rom.sha1;
  // Members by size and CRC, for lookups that do not scan every member.
  function indexOf(members) {
    const by = new Map();
    for (const m of members) {
      const k = key(m.size,m.crc);
      if (!by.has(k)) by.set(k,[]);
      by.get(k).push(m);
    }
    return by;
  }
  const lookup = (idx,rom) => idx.get(key(rom.size,rom.crc)) ?? [];

  // Console games use the existing per-game path. Mixed ZIPs try arcade first and
  // say how many console files they also hold, so neither is lost.
  const isConsole = m => !!globalThis.RetroCarts?.accepts(m.name ?? m,m.size) && !/\.zip$/i.test(m.name ?? m);
  // Names, or members with their sizes (a README.md is no Mega Drive game).
  function classify(names) {
    const count = names.filter(isConsole).length;
    return !names.length ? 'empty' : count === names.length ? 'console' : count ? 'mixed' : 'arcade';
  }

  function message(r) {
    return {
      ready:T("아케이드 게임 세트를 확인했습니다."),
      incomplete:T("게임 세트에 필요한 파일이 빠져 있습니다."),
      'bad-content':T("게임 세트 안의 파일 내용이 맞지 않습니다. 원본을 다시 확인하세요."),
      'needs-files':T("이 게임에 필요한 다른 세트 파일을 함께 선택해야 합니다."),
      'unsupported-board':T("이 기판은 아직 지원하지 않습니다."),
      'support-file':T("다른 게임에 필요한 기본 파일입니다. 게임 세트와 함께 선택하세요."),
      'not-a-game':T("게임이 아닌 기계(경품·도박·기계 장치)라서 열지 않습니다."),
      'not-working':T("에뮬레이터가 아직 제대로 돌리지 못하는 기판입니다."),
      'unverified-parent':T("이 게임의 원본 기판이 같은 엔진에 없어 아직 확인하지 못했습니다."),
      'no-own-files':T("이 기판만의 파일이 없어 고른 ZIP으로 어떤 게임인지 구별할 수 없습니다."),
      'needs-disk':T("이 게임은 디스크(CHD) 자료가 필요한데, 아직 지원하지 않습니다."),
      'unverified-data':T("이 게임에 필요한 일부 파일은 정상 원본이 알려져 있지 않아 확인할 수 없습니다."),
      'special-controls':T("이 게임은 일반 방향키와 버튼 6개로는 할 수 없는 조작이 필요합니다."),
      'name-only':T("파일 이름은 알려진 게임과 같지만 안의 내용이 그 게임이 아닙니다."),
      unknown:T("알려진 아케이드 게임 세트가 아닙니다."),
      'bad-zip':T("ZIP을 확인하지 못했습니다.")
    }[r];
  }
  function freeze(result) {
    for (const k of ['missing','wrong','blocks','cautions','controlNotes','choices']) if (result[k]) result[k] = Object.freeze(result[k]);
    for (const k of ['needs','needFiles']) if (result[k]) result[k] = Object.freeze(Object.fromEntries(
      Object.entries(result[k]).map(([n,v]) => [n,Object.freeze(v)])));
    return Object.freeze(result);
  }

  // Sets this ZIP's members touch, the best one and every set it fully holds.
  function candidates(cat,zip,mine) {
    const touched = new Set();
    for (const [k] of mine) for (const s of cat.index.get(k) ?? []) touched.add(s);
    let best = null;
    const full = [];
    for (const s of touched) {
      const own = s.required.filter(r => !r.merge);
      // Nothing of its own to recognise it by: the parent or BIOS it shares files with is the match.
      if (!own.length) continue;
      const hit = r => lookup(mine,r).some(m => same(r,m));
      const ownHits = own.filter(hit).length, allHits = s.required.filter(hit).length;
      if (!ownHits) continue;
      if (ownHits === own.length) full.push(s);
      // Complete own ROMs first, then more matched ROMs (a non-merged clone over its
      // parent), then the file name, then a game over a BIOS, then the name (stable).
      const score = [ownHits / own.length,allHits,s.name === zip ? 1 : 0,s.kind === 'game' ? 1 : 0];
      const i = best ? score.findIndex((v,k) => v !== best.score[k]) : -1;
      if (!best || (i >= 0 && score[i] > best.score[i]) || (i < 0 && s.name < best.s.name)) best = {s,score};
    }
    return {best:best?.s ?? null,full:full.sort((a,b) => a.name < b.name ? -1 : 1)};
  }

  function evaluate(cat,set,z,pool) {
    const result = {kind:'arcade',set:set.name,machine:set.machine,bundle:set.bundle,
      key:set.bundle+'/'+set.machine+'/'+set.name,title:set.title,year:set.year,manufacturer:set.manufacturer,
      save:set.save,driver:set.driver,sample:set.sample,
      input:set.input,blocks:set.blocks.slice(),cautions:set.cautions.slice(),controlNotes:set.controlNotes.slice(),
      missing:[],wrong:[],needs:{parent:[],bios:[],device:[],disk:[]},needFiles:{},conflict:false};
    const found = new Map();
    // A set's own ROMs come from its own ZIP only; ROMs it shares with a parent,
    // BIOS or device may also come from the other ZIPs chosen with it.
    const locate = (rom,where) => {
      const list = lookup(where,rom);
      if (list.some(m => conflict(rom,m))) result.conflict = true;
      return list.find(m => same(rom,m));
    };
    const need = (kind,owner,rom) => {
      if (!result.needs[kind].includes(owner)) result.needs[kind].push(owner);
      if (rom) (result.needFiles[owner] ??= []).push(rom);
    };
    for (const rom of set.required) {
      const m = locate(rom,z.index) ?? (rom.merge ? locate(rom,pool) : undefined);
      if (m) { found.set(rom.name,m); continue; }
      if (!rom.merge) {
        result.missing.push(rom.name);
        if (z.byName.has(rom.name.toLowerCase())) result.wrong.push(rom.name);
        continue;
      }
      const from = origin(cat.byName,set,rom);
      need(from.kind === 'bios' ? 'bios' : 'parent',from.name,rom.merge);
    }
    for (const d of set.devices) {
      for (const rom of cat.byName.get(d).required) {
        const m = locate(rom,pool);
        if (m) found.set(d+'/'+rom.name,m);
        else need('device',d,rom.name);
      }
    }
    for (const d of set.disks) if (!d.optional) need('disk',d.name);
    const files = result.wrong.length || result.conflict ? 'bad-content' : result.missing.length ? 'incomplete' :
      ['parent','bios','device'].some(k => result.needs[k].length) ? 'needs-files' : 'ready';
    result.files = files;
    // Why it cannot be played comes first; the file state is kept for guidance.
    const status = result.blocks[0] ?? files;
    result.status = status;
    result.playable = status === 'ready';
    // Files complete and only controls in the way: it can still be started, not counted as playable.
    result.startable = files === 'ready' && result.blocks.every(b => b === 'special-controls');
    result.message = message(status);
    if (z.zip !== set.name && cat.byName.has(z.zip)) result.namedAs = z.zip;
    result.role = set.kind;
    return {result,found};
  }

  // Inspect one window's selection of ZIPs together, so a game set can use
  // the parent, BIOS or device sets picked with it. User files stay in this
  // window; only frozen results leave, and assemble() needs the same result.
  async function inspect(files,cat,{signal,onProgress} = {}) {
    check(cat?.byName instanceof Map && cat.index instanceof Map,T("목록 없음"));
    files = Array.from(files);
    if (files.length > maxFiles) throw new Error(T("한 번에 최대 {0}개 파일까지 확인합니다.", [maxFiles]));
    const zips = [];
    let budget = maxBytes;
    for (const [i,file] of files.entries()) {
      if (signal?.aborted) throw new DOMException(T("취소했습니다."),'AbortError');
      const zip = file.name.replace(/\.zip$/i,'').toLowerCase();
      const entry = {file:i,zip,members:[],error:null,kind:'arcade',consoleFiles:0,total:0};
      zips.push(entry);
      if (!/\.zip$/i.test(file.name)) { entry.kind = 'not-zip'; continue; }
      try {
        const list = await RetroZipSet.members(file,{signal,onProgress});
        const names = list.map(m => m.name);
        entry.kind = classify(list);
        entry.consoleFiles = list.filter(isConsole).length;
        entry.total = list.length;
        if (entry.kind === 'console') continue;
        // Read only members a catalog ROM could match by size, plus same-name
        // members, whose actual content decides between bad dump and corruption.
        const wanted = list.filter(item => cat.sizes.has(item.size) || cat.romNames.has(item.name.toLowerCase()));
        budget -= wanted.reduce((n,item) => n+item.size,0);
        if (budget < 0) throw new Error(T("한 번에 확인할 수 있는 크기는 모두 합해 512MiB입니다."));
        // One pass through the ZIP; members are kept only once the whole ZIP checked out.
        const sums = await RetroZipSet.digestAll(wanted,{signal,onProgress:p => onProgress?.({...p,file:i,files:files.length})});
        entry.members = wanted.map((item,k) => ({name:item.name,size:sums[k].size,crc:sums[k].crc,sha1:sums[k].sha1,item,zip:i}));
      } catch (e) {
        if (e.name === 'AbortError') throw e;
        entry.kind = 'arcade';
        entry.error = e.message;
        // Nothing read from a refused ZIP before the error stands in for another game's files.
        entry.members = [];
      }
    }
    for (const z of zips) {
      z.index = indexOf(z.members);
      z.byName = new Map(z.members.map(m => [m.name.toLowerCase(),m]));
    }
    const pool = indexOf(zips.flatMap(z => z.members));
    const evaluated = (set,z) => {
      const {result,found} = evaluate(cat,set,z,pool);
      const frozen = freeze({file:z.file,name:files[z.file].name,...result,
        extra:z.total-new Set([...found.values()].filter(m => m.zip === z.file)).size,
        ...(z.consoleFiles ? {alsoConsole:z.consoleFiles} : {})});
      if (frozen.startable) handles.set(frozen,{cat,set,found});
      return frozen;
    };
    return Object.freeze(zips.map(z => {
      const base = {file:z.file,name:files[z.file].name};
      if (z.kind === 'console' || z.kind === 'not-zip' || z.kind === 'empty') {
        return freeze({...base,kind:z.kind,status:z.kind,playable:false});
      }
      if (z.error) return freeze({...base,kind:'arcade',status:'bad-zip',playable:false,message:message('bad-zip')+' '+z.error});
      const {best,full} = candidates(cat,z.zip,z.index);
      if (!best) {
        if (z.kind === 'mixed') return freeze({...base,kind:'console',status:'console',playable:false});
        const status = cat.byName.has(z.zip) ? 'name-only' : 'unknown';
        return freeze({...base,kind:'arcade',status,playable:false,message:message(status),
          ...(status === 'name-only' ? {namedAs:z.zip} : {})});
      }
      const first = evaluated(best,z);
      // A merged ZIP holds a parent and its clones: each one it fully holds can be chosen.
      const games = full.filter(s => s !== best && s.kind === 'game');
      const others = games.slice(0,maxChoices).map(s => evaluated(s,z));
      if (!others.length) return first;
      // More games in one ZIP than are listed: say how many were left out instead of dropping them silently.
      const out = freeze({...first,choices:[first,...others],...(games.length > maxChoices ? {choicesCut:games.length - maxChoices} : {})});
      const h = handles.get(first);
      if (h) handles.set(out,h);
      return out;
    }));
  }

  async function identity(parts) {
    const text = new TextEncoder().encode(JSON.stringify(parts));
    if (globalThis.crypto?.subtle) {
      const d = new Uint8Array(await crypto.subtle.digest('SHA-256',text));
      return Array.from(d,b => b.toString(16).padStart(2,'0')).join('');
    }
    if (globalThis.RetroMame?.sha256js) return globalThis.RetroMame.sha256js(text);
    throw new Error(T("이 브라우저에서는 게임 식별자를 만들 수 없습니다."));
  }

  // Unpack exactly the matched members of a set for the engine in this window, recheck
  // each against the catalog, and name them as MAME looks for them: the set's own and
  // shared (parent, BIOS) files in the machine's folder, a device's in the device's.
  async function assemble(result,{signal,onProgress} = {}) {
    const handle = handles.get(result);
    if (!handle) throw new Error(T("목록에서 아케이드 게임을 다시 선택하세요."));
    const {set,found,cat} = handle, out = [], spec = [];
    for (const [k] of found) {
      const [owner,rom] = k.includes('/') ? k.split('/') : [set.name,k];
      const r = (owner === set.name ? set : cat.byName.get(owner)).roms.find(x => x.name === rom);
      spec.push({key:k,folder:owner === set.name ? set.machine : owner,rom:r});
    }
    spec.sort((a,b) => a.key < b.key ? -1 : 1);
    const total = spec.reduce((n,s) => n + s.rom.size,0);
    if (total > maxBytes) throw new Error(T("이 게임은 한 번에 열 수 있는 크기(512MiB)를 넘습니다."));
    // Each selected ZIP is read once, front to back; members come back in spec order.
    const groups = new Map(), got = new Map();
    for (const s of spec) {
      const {zip} = found.get(s.key);
      if (!groups.has(zip)) groups.set(zip,[]);
      groups.get(zip).push(s);
    }
    let done = 0;
    for (const group of groups.values()) {
      if (signal?.aborted) throw new DOMException(T("취소했습니다."),'AbortError');
      // One member may serve two names (same bytes): read it once.
      const items = [...new Set(group.map(s => found.get(s.key).item))];
      const sums = await RetroZipSet.unpackAll(items,
        {signal,onProgress:p => onProgress?.({...p,loaded:done+p.loaded,total})});
      group.forEach(s => got.set(s.key,sums[items.indexOf(found.get(s.key).item)]));
      done += items.reduce((n,item) => n+item.size,0);
    }
    for (const s of spec) {
      const {sum,file} = got.get(s.key);
      if (!same(s.rom,sum) || sum.size !== s.rom.size) throw new Error(T("선택한 뒤 게임 세트 파일이 바뀌었습니다. 다시 선택하세요."));
      out.push(Object.freeze({set:s.folder,name:s.rom.name,file}));
    }
    // Saved states belong to this exact composition on this engine, not to a file name.
    const id = await identity([cat.engine.name,cat.engine.version,set.bundle,set.machine,set.name,
      spec.map(s => [s.folder,s.rom.name,s.rom.size,s.rom.crc,s.rom.sha1 ?? ''])]);
    return Object.freeze({set:set.name,machine:set.machine,bundle:set.bundle,engine:cat.engine,id,
      save:set.save,title:set.title,files:Object.freeze(out)});
  }

  globalThis.RetroArcade = Object.freeze({catalog,classify,inspect,assemble,
    limits:Object.freeze({maxFiles,maxBytes,maxRom,maxSets,maxButtons,maxChoices})});
})();
