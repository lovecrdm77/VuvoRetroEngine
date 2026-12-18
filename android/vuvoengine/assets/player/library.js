(() => {
  'use strict';
  // Load storage.js first. UI: RetroLibrary.onWarning(showWarning);
  // const rows = await RetroLibrary.list(); // most recent first, metadata only
  // await RetroLibrary.favorite(rows[0],true);
  // await RetroLibrary.remove(row); // after confirmation and closing that game
  // Writes return {persistent,value}. false means session only, including removal.
  // Re-select the file with RetroCarts after reload. No file token is stored.
  const warnings = new Set();
  let lastWarning = '';
  const run = RetroStorage.create(message => {
    lastWarning = message;
    for (const fn of warnings) { try { fn(message); } catch {} }
  });
  function onWarning(fn) {
    warnings.add(fn);
    if (lastWarning) fn(lastWarning);
    return () => warnings.delete(fn);
  }
  const slots = Object.freeze(['auto','1','2','3']);
  const hex = v => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
  function key({system,id}) {
    if (!RetroEngines.inspect(system) || !hex(id)) throw new Error(T("게임 식별 정보 오류"));
    return 'g:'+system+':'+id;
  }
  function slotKey(game,slot) {
    if (!slots.includes(slot)) throw new Error(T("저장 칸을 확인하세요."));
    return 's:'+key(game)+':'+slot;
  }
  function fresh({name,system,id}) {
    return {key:key({system,id}),system,id,
      name:String(name || '').split(/[\\/]/).pop().replace(/[\x00-\x1f]/g,'').slice(0,180),
      tag:Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-'),
      favorite:false,plays:0,playedMs:0,lastPlayed:0,slots:{}};
  }
  const conflict = () => Object.assign(new Error(T("다른 작업에서 게임 기록을 변경했습니다. 목록을 다시 확인하세요.")),{code:'CONFLICT'});
  function guard(row,expected,slot) {
    if (row?.tag !== expected?.tag ||
        (slot && row?.slots[slot]?.revision !== expected?.slots[slot]?.revision)) throw conflict();
  }
  function binary(game,snap) {
    const engine = RetroEngines.inspect(game.system).engine;
    if (!snap || snap.system !== game.system || snap.romHash !== game.id ||
        snap.engine !== engine.id+'@'+engine.version || !hex(snap.checksum) ||
        !(snap.state instanceof Uint8Array) || !snap.state.length ||
        !(snap.sram instanceof Uint8Array)) throw new Error(T("저장본 형식이나 게임 정보가 다릅니다."));
    const {system,engine:version,romHash,checksum,state,sram} = snap;
    return {system,engine:version,romHash,checksum,state:new Uint8Array(state),sram:new Uint8Array(sram)};
  }
  // Only metadata and the explicitly selected binary fields cross this boundary.
  function copy(row) {
    return row && {...row,slots:Object.fromEntries(Object.entries(row.slots).map(([k,v]) => [k,{...v}]))};
  }
  function update(row,extra = []) {
    return {changes:[[row.key,row],...extra],value:copy(row)};
  }
  async function list() {
    return (await run(null,rows => ({value:rows.map(copy).sort((a,b) => b.lastPlayed-a.lastPlayed)}))).value;
  }
  async function get(game) {
    return (await run([key(game)],([row]) => ({value:copy(row)}))).value;
  }
  async function load(game,slot = 'auto') {
    slot = String(slot);
    return (await run([key(game),slotKey(game,slot)],([row,snap]) => {
      if (!row?.slots[slot] && snap == null) return {value:{row:copy(row),backup:null}};
      if (!row?.slots[slot] || snap == null) throw new Error(T("저장본을 읽지 못했습니다."));
      return {value:{row:copy(row),backup:binary(game,snap)}};
    })).value;
  }
  function favorite(game,flag) {
    return run([key(game)],([row]) => {
      if (game.tag) guard(row,game);
      return update({...(row || fresh(game)),favorite:flag === true});
    },true);
  }
  function remove(game) {
    const keys = [key(game),...slots.map(slot => slotKey(game,slot))];
    return run(keys,([row]) => {
      if (game.tag) guard(row,game);
      return {changes:keys.map(k => [k,null]),value:!!row};
    },true);
  }
  // Player lifecycle. Each play session owns a revision per slot. Older
  // sessions may add time, but cannot replace a save they have never seen.
  function begin(game,expected,signal) {
    const meta = fresh(game);
    return run([meta.key],([row]) => {
      guard(row,expected);
      for (const slot of slots) guard(row,expected,slot);
      const base = row || meta;
      return update({...base,plays:base.plays+1,lastPlayed:Date.now()});
    },true,signal);
  }
  function record(expected,elapsed,slot,snapshot) {
    const keys = [key(expected)];
    let data;
    if (slot != null) {
      slot = String(slot);
      keys.push(slotKey(expected,slot));
      data = binary(expected,snapshot);
    }
    if (!Number.isFinite(elapsed) || elapsed < 0) throw new Error(T("플레이 시간 오류"));
    const baseline = copy(expected);
    return run(keys,([row]) => {
      guard(row,baseline,slot);
      const next = {...row,playedMs:row.playedMs+Math.round(elapsed)};
      if (data) {
        const revision = (row.slots[slot]?.revision || 0)+1;
        next.slots = {...row.slots,[slot]:{revision,savedAt:Date.now()}};
      }
      const result = update(next,data ? [[keys[1],data]] : []);
      result.value.slots = baseline.slots;
      if (data) result.value.slots[slot] = {...next.slots[slot]};
      return result;
    },true);
  }
  globalThis.RetroLibrary = Object.freeze({
    onWarning,slots,list,get,favorite,remove,load,begin,record
  });
})();
