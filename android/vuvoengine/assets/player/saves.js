// VuvoRetro Engine backup page (GPL-3.0-or-later). Reads every row of the save database (storage.js:
// "g:<system>:<id>" is a game's record, "s:g:<system>:<id>:<slot>" one save) for SaveBackup.java, and
// puts a checked backup back game by game. Byte arrays travel apart from the JSON.
(() => {
  'use strict';
  globalThis.T ??= text => text;  // engines.js (which versions there are) with no words on this page
  const host = globalThis.VuvoRetroSaves, GAME = /^g:[a-z0-9]{2,8}:[0-9a-f]{64}$/, SAVE = /^s:(g:[a-z0-9]{2,8}:[0-9a-f]{64}):(auto|1|2|3|before)$/;
  const SLOTS = ['auto','1','2','3','before'];
  const open = () => new Promise((resolve,reject) => {
    const req = indexedDB.open('VuvoRetro',1);
    req.onupgradeneeded = () => req.result.createObjectStore('items');
    req.onsuccess = () => resolve(req.result);
    req.onerror = req.onblocked = () => reject(req.error || Error('blocked'));
  });
  const asked = req => new Promise((resolve,reject) => { req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error); });
  // {a:Uint8Array} -> {a:{$bytes:[start,length]}} + the bytes one after another.
  function pack(value) {
    const parts = [];
    let at = 0;
    const walk = v => {
      if (v instanceof Uint8Array) { const ref = {$bytes:[at,v.length]}; parts.push(v); at += v.length; return ref; }
      if (Array.isArray(v)) return v.map(walk);
      if (v && typeof v === 'object') {
        if (Object.getPrototypeOf(v) !== Object.prototype) throw Error('type');
        return Object.fromEntries(Object.entries(v).map(([k,x]) => [k,walk(x)]));
      }
      if (v === undefined || ['string','number','boolean'].includes(typeof v) || v === null) return v;
      throw Error('type');
    };
    return {value:walk(value),parts};
  }
  function unpack(value,bytes) {
    const walk = v => {
      if (Array.isArray(v)) return v.map(walk);
      if (!v || typeof v !== 'object') return v;
      if (v.$bytes) {
        const [at,n] = v.$bytes;
        if (!Number.isSafeInteger(at) || !Number.isSafeInteger(n) || at < 0 || n < 0 || at+n > bytes.length) throw Error('bytes');
        return bytes.slice(at,at+n);
      }
      return Object.fromEntries(Object.entries(v).map(([k,x]) => [k,walk(x)]));
    };
    return walk(value);
  }
  function base64(b) {
    let s = '';
    for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode.apply(null,b.subarray(i,i+8192));
    return btoa(s);
  }
  async function backup(db) {
    const keys = (await asked(db.transaction('items').objectStore('items').getAllKeys())).filter(k => GAME.test(k) || SAVE.test(k));
    let n = 0, games = 0;
    for (const key of keys) {
      const row = await asked(db.transaction('items').objectStore('items').get(key));
      if (row == null) continue;
      const {value,parts} = pack(row);
      if (!host.item(n,JSON.stringify({key,value}))) throw Error('write');
      for (const p of parts) for (let i = 0; i < p.length; i += 393216) if (!host.bytes(base64(p.subarray(i,i+393216)))) throw Error('write');
      n++;
      if (GAME.test(key)) games++;
    }
    host.done(n,games,0);
  }
  const hex = b => Array.from(new Uint8Array(b),v => v.toString(16).padStart(2,'0')).join('');
  const sha = async b => hex(await crypto.subtle.digest('SHA-256',b));
  // This app can open the save: made by the version of the engine that is here, and as it was when it was saved
  // (the workers' checksum(), the arcade player's own).
  async function opens(row) {
    const engine = globalThis.RetroEngines?.inspect(row.system)?.engine;
    if (!engine || (row.engine !== engine.id+'@'+engine.version &&
      !(row.system === 'nds' && ['skyemu@e339dc73ef72-v1','melonds@1.1-b86390e4-v1'].includes(row.engine)))) return false;
    const state = await sha(row.state);
    return row.checksum === (row.system === 'arcade' ? state :
      await sha(new TextEncoder().encode([row.system,row.engine,row.romHash,state,await sha(row.sram)].join('|'))));
  }
  async function part(name,kind) {
    const r = await fetch('../vr/'+name,{cache:'no-store'});
    if (!r.ok) throw Error('read '+name);
    return kind === 'json' ? r.json() : new Uint8Array(await r.arrayBuffer());
  }
  async function restore(db) {
    const {items} = await part('vuvoretro-saves.json','json');
    const games = new Map(), saves = [];
    for (let n = 0; n < items; n++) {
      const {key,value} = await part('web/'+n+'.json','json');
      if (GAME.test(key)) {
        if (!value || value.key !== key || 'g:'+value.system+':'+value.id !== key || typeof value.tag !== 'string' ||
            !value.slots || typeof value.slots !== 'object' || games.has(key)) throw Error('record');
        games.set(key,{value,saves:new Map()});
      } else if (SAVE.test(key)) saves.push({n,key,value});
      else throw Error('key');
    }
    for (const s of saves) {
      const [,game,slot] = SAVE.exec(s.key), g = games.get(game);
      // A save without its record was never shown to the player: leave it out.
      if (g?.value.slots[slot]) g.saves.set(slot,s);
    }
    for (const g of games.values())
      if (Object.keys(g.value.slots).some(slot => !SLOTS.includes(slot) || !g.saves.has(slot))) throw Error('slots');
    async function save(g,s) {
      const row = unpack(s.value,await part('web/'+s.n+'.bin'));
      if (!(row.state instanceof Uint8Array) || !(row.sram instanceof Uint8Array) || row.system !== g.value.system || row.romHash !== g.value.id) throw Error('save');
      return row;
    }
    // Every save is read once before anything changes. One this version cannot open is left out, and what is in
    // its place stays: it would only replace a save that works.
    let left = 0;
    for (const g of games.values()) {
      g.left = new Set();
      for (const [slot,s] of g.saves) if (!await opens(await save(g,s))) { g.left.add(slot); left++; }
    }
    // Each game changes in one step: its record and all slots, or nothing.
    for (const [key,g] of games) {
      const rows = [];
      for (const [slot,s] of g.saves) if (!g.left.has(slot)) rows.push(['s:'+key+':'+slot,await save(g,s)]);
      await new Promise((resolve,reject) => {
        const tx = db.transaction('items','readwrite'), store = tx.objectStore('items');
        tx.oncomplete = resolve;
        tx.onabort = tx.onerror = () => reject(tx.error || Error('write'));
        const now = store.get(key);
        now.onsuccess = () => {
          const slots = {};
          for (const slot of SLOTS) {
            const kept = g.left.has(slot) ? now.result?.slots?.[slot] : g.value.slots[slot];
            if (kept) slots[slot] = kept;
            if (!g.left.has(slot)) store.delete('s:'+key+':'+slot);
          }
          for (const [k,row] of rows) store.put(row,k);
          store.put({...g.value,slots},key);
        };
      });
    }
    host.done(items,games.size,left);
  }
  open().then(db => (location.hash === '#restore' ? restore : backup)(db)).catch(e => host.fail(String(e && e.message || e).slice(0,100)));
})();
