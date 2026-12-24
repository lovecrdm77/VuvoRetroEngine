(() => {
  'use strict';
  // Private to the library. Changes run synchronously inside one IDB
  // transaction. A temporary overlay never gets replayed onto newer data: once
  // there is room again it is written only over the very record it was made from.
  function create(warn) {
    let db, tail = Promise.resolve(), limited = false;
    const overlay = new Map(), cache = new Map(), seen = new Map();
    const mark = row => row ? row.tag+'|'+Object.entries(row.slots).map(([k,v]) => k+':'+v.revision).sort().join() : '';
    const note = (key,row) => { if (key.startsWith('g:') && !overlay.has(key)) seen.set(key,mark(row)); };
    function temporary() {
      if (!limited) warn(T("저장 공간이 부족하거나 제한되었습니다. 변경은 이 탭에만 남고 이전 기록이 안 보일 수 있습니다."));
      limited = true;
    }
    async function connect() {
      if (db) return db;
      return new Promise((resolve,reject) => {
        // The native shells previously shipped the seven-system library.
        // Continue using its existing origin + database. The web and FacRunner
        // arcade edition retain their own database without copying user saves.
        const native = globalThis.location?.origin==='https://appassets.androidplatform.net' ||
          (globalThis.location?.protocol==='file:' && /(?:^| )VuvoRetroShell\/1(?: |$)/.test(globalThis.navigator?.userAgent||''));
        const req = indexedDB.open(native?'VuvoRetro':'VuvoRetroArcade',1);
        let ended = false;
        // Desktop renders the folder independently of this background read. Let
        // IndexedDB finish creating the store even on a slow first start. A timer
        // here used to abort a valid upgrade and report it as a storage failure.
        const timer = globalThis.Desktop ? null : setTimeout(fail,3000);
        function fail() {
          ended = true;
          clearTimeout(timer);
          reject(new Error(T("저장소를 열 수 없습니다.")));
        }
        req.onblocked = req.onerror = fail;
        req.onupgradeneeded = () => {
          if (ended) req.transaction.abort();
          else req.result.createObjectStore('items');
        };
        req.onsuccess = () => {
          clearTimeout(timer);
          const handle = req.result;
          if (ended) return handle.close();
          db = handle;
          handle.onversionchange = handle.onclose = () => {
            if (db === handle) db = null;
            handle.close();
          };
          resolve(handle);
        };
      });
    }
    // Keys beginning with g: are small metadata. Never cache disk snapshots.
    function remember(key,value) {
      if (key.startsWith('g:')) {
        if (value) cache.set(key,value);
        else cache.delete(key);
      }
    }
    async function perform(keys,change,write,signal) {
      const check = () => {
        if (signal?.aborted) throw new DOMException(T("취소되었습니다."),'AbortError');
      };
      check();
      const listing = !keys;
      let result, fault, disk = false, held = [];
      function compute(rows) {
        try {
          if (listing) {
            if (rows) {
              cache.clear();
              for (const row of rows) { cache.set(row.key,row); note(row.key,row); }
            }
            for (const [k,v] of overlay) remember(k,v);
            return change([...cache.values()]);
          }
          return change(keys.map((k,i) => {
            if (rows) note(k,rows[i]);
            if (overlay.has(k)) return overlay.get(k);
            if (rows) remember(k,rows[i]);
            return rows ? rows[i] : cache.get(k);
          }));
        } catch (e) { fault = e; throw e; }
      }
      let abortTx;
      try {
        const handle = await connect();
        check();
        await new Promise((resolve,reject) => {
          const tx = handle.transaction('items',write ? 'readwrite' : 'readonly');
          abortTx = () => {
            try { tx.abort(); } catch { /* already committed */ }
          };
          signal?.addEventListener('abort',abortTx,{once:true});
          const store = tx.objectStore('items');
          tx.oncomplete = resolve;
          tx.onabort = () => reject(tx.error);
          const reads = listing ? [store.getAll(IDBKeyRange.bound('g:','g;'))]
            : keys.map(k => store.get(k));
          reads[reads.length-1].onsuccess = () => {
            try {
              check();
              const rows = listing ? reads[0].result : reads.map(r => r.result);
              result = compute(rows);
              if (!write) return;
              const game = keys.findIndex(k => k.startsWith('g:'));
              if (keys.some(k => overlay.has(k))) {
                if (game < 0 || seen.get(keys[game]) !== mark(rows[game])) return;
                held = [...overlay].filter(([k]) => k === keys[game] || k.startsWith('s:'+keys[game]+':'));
              }
              for (const [k,v] of [...held,...result.changes]) {
                if (v == null) store.delete(k);
                else store.put(v,k);
              }
              disk = true;
            } catch { abortTx(); }
          };
        });
      } catch (e) {
        check();
        if (fault) throw fault;
        disk = false;
        temporary();
        db?.close();
        db = null;
        if (!result) result = compute(null);
      } finally {
        if (abortTx) signal?.removeEventListener('abort',abortTx);
      }
      check();
      if (write) {
        if (!disk) temporary();
        else {
          for (const [k] of held) overlay.delete(k);
          if (!overlay.size) limited = false;
        }
        for (const [k,v] of result.changes) {
          if (!disk) overlay.set(k,v);
          else note(k,v);
          remember(k,v);
        }
      }
      return {value:result.value,persistent:write ? disk : !limited};
    }
    const run = (keys,change,write = false,signal) => {
      const pending = tail.then(() => perform(keys,change,write,signal));
      tail = pending.then(() => {},() => {});
      return pending;
    };
    run.canFork = () => !limited && !overlay.size;
    return run;
  }
  globalThis.RetroStorage = Object.freeze({create});
})();
