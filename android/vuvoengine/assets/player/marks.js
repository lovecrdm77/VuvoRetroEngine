// VuvoRetro Engine: mark a moment of the game, go back to it (as in the Windows engine, Marks.h).
// Copyright (C) 2026 GNSOFTECH. GPL-3.0-or-later.
// One button marks the moment and the other returns there, without a question, a slot or a pause. The newest three are
// kept while the game is open, and the newest one for the next time. The ordinary saves are never touched.
(() => {
  'use strict';
  const MOST = 3, AGAIN = 1500;                 // ms after going back in which the button means the mark before that one
  const GAMES = 12, LARGEST = 64*1024*1024;     // what stays for the next time
  let base;
  const open = () => base ??= new Promise((done,fail) => {
    const r = indexedDB.open('vuvoretro-marks',1);
    r.onupgradeneeded = () => r.result.createObjectStore('marks').createIndex('at','at');
    r.onsuccess = () => done(r.result);
    r.onerror = r.onblocked = () => fail(r.error);
  });
  const ended = t => new Promise((done,fail) => { t.oncomplete = () => done(); t.onerror = t.onabort = () => fail(t.error); });
  async function read(key) {
    const q = (await open()).transaction('marks').objectStore('marks').get(key);
    return new Promise((done,fail) => { q.onsuccess = () => done(q.result?.copy); q.onerror = () => fail(q.error); });
  }
  async function write(key,copy) {
    if (copy.state.length+copy.sram.length > LARGEST) return;
    const t = (await open()).transaction('marks','readwrite'), store = t.objectStore('marks');
    store.put({at:Date.now(),copy},key);
    const all = store.count();
    all.onsuccess = () => {
      let over = all.result-GAMES;
      if (over > 0) store.index('at').openKeyCursor().onsuccess = e => {
        const c = e.target.result;
        if (c && over-- > 0) { store.delete(c.primaryKey); c.continue(); }
      };
    };
    await ended(t);
  }
  // player: {mark(spare),recall(copy),marks()}; say(text[, name of a button, what it does]).
  function create({player,say}) {
    let key = '', list = [], at = -1, until = 0, undo = null, busy = false;
    async function game(id) {
      if (id === key) return;
      key = id; list = []; at = -1; until = 0; undo = null;
      const own = player.marks?.();
      if (own) { list = own; return; }
      const old = await read(id).catch(() => null);
      if (old && key === id) list.unshift(old);
    }
    // One at a time; what a second press in between asks for is already on its way.
    async function alone(work,failed) {
      if (busy) return;
      busy = true;
      const id = key;
      try { await work(id); }
      catch (e) { if (e?.name !== 'AbortError' && id === key) say(failed); }
      finally { busy = false; }
    }
    const mark = () => alone(async id => {
      const copy = await player.mark(false);
      if (id !== key) return;
      list = [...list,copy].slice(-MOST);
      at = -1; until = 0;
      say(T("마크했습니다"));
      if (copy.state) write(id,copy).catch(() => {});
    },T("마크하지 못했습니다."));
    const recall = () => alone(async id => {
      if (!list.length) return say(T("아직 마크가 없습니다"));
      const chain = performance.now() < until;
      at = chain ? Math.max(0,at-1) : list.length-1;
      // The moment left by going back, for a press by mistake.
      if (!chain) undo = await player.mark(true).catch(() => null);
      await player.recall(list[at]);
      if (id !== key) return;
      until = performance.now()+AGAIN;
      const left = undo;
      say(T("마크로 돌아갔습니다"),left && T("리콜 취소"),() => alone(async () => {
        await player.recall(left);
        until = 0;
        say(T("리콜을 취소했습니다"));
      },T("돌아가지 못했습니다.")));
    },T("돌아가지 못했습니다."));
    return Object.freeze({game,mark,recall});
  }
  globalThis.VuvoMarks = Object.freeze({create});
})();
