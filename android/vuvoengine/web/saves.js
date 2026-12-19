// VuvoRetro Engine backup page (GPL-3.0-or-later). Reads every row of the save database (storage.js:
// "g:<system>:<id>" is a game's record, "s:g:<system>:<id>:<slot>" one save) for SaveBackup.java, and
// puts a checked backup back game by game. Byte arrays travel apart from the JSON.
(() => {
  'use strict';
  const host = globalThis.VuvoRetroSaves, GAME = /^g:[a-z0-9]{2,8}:[0-9a-f]{64}$/, SAVE = /^s:(g:[a-z0-9]{2,8}:[0-9a-f]{64}):(auto|1|2|3)$/;
  const SLOTS = ['auto','1','2','3'];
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
    host.done(n,games);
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
    // Each game changes in one step: its record and all four slots, or nothing.
    for (const [key,g] of games) {
      const rows = [];
      for (const [slot,s] of g.saves) {
        const row = unpack(s.value,await part('web/'+s.n+'.bin'));
        if (!(row.state instanceof Uint8Array) || !(row.sram instanceof Uint8Array) || row.system !== g.value.system || row.romHash !== g.value.id) throw Error('save');
        rows.push(['s:'+key+':'+slot,row]);
      }
      await new Promise((resolve,reject) => {
        const tx = db.transaction('items','readwrite'), store = tx.objectStore('items');
        tx.oncomplete = resolve;
        tx.onabort = tx.onerror = () => reject(tx.error || Error('write'));
        for (const slot of SLOTS) store.delete('s:'+key+':'+slot);
        for (const [k,row] of rows) store.put(row,k);
        store.put(g.value,key);
      });
    }
    host.done(items,games.size);
  }
  open().then(db => (location.hash === '#restore' ? restore : backup)(db)).catch(e => host.fail(String(e && e.message || e).slice(0,100)));
})();
