(() => {
  'use strict';
  // Classic order: engines.js, runtime.js, cartridges.js, demos.js, notices.js,
  // storage.js, library.js, input.js, output.js, policy.js, player.js, app.js.
  // const p = RetroPlayer.create({root,canvas,onChange:render,onWarning:toast});
  // const entries = await RetroCarts.scan(file,{signal,onProgress});
  // const [demo] = await RetroCarts.scanBuiltin(RetroDemos[0]);
  // From a Play click: p.unlockAudio(); await p.start(entry,{signal,confirm,expected:row});
  // Default slot is 'auto'. RESTORE error: cancel (keep previous game) or
  // p.start(entry,{restart:true}) to start clean while protecting the backup.
  // Only after explicit consent use replaceAuto:true to allow replacing it.
  // When returning from native suspension call p.resume() only on user tap.
  // On native background callbacks use p.pause(). Set root.tabIndex=-1.
  // Mark controls with data-dpad or data-key="A"/"B"/"Start"/"Select"/"L"/"R".
  // p.state().phase drives the UI. RetroPolicy.adPlacement(p.state(),screen)
  // checks location only. RetroPolicy.adsEnabled is false.
  // await p.save(1) after user confirmation; await p.restore(1) for that game.
  // p.effect('pixel'|'smooth'|'crt'); p.mute(true); await p.pause(); p.resume();
  // p.cancel(); await p.close() to return to library; await p.dispose() on unmount.
  function create({root,canvas,onMsxFrame,onChange = () => {},onWarning = () => {}}) {
    const lib = RetroLibrary, writer = lib.automatic?.();
    const warn = message => { try { onWarning(message); } catch {} };
    const lower=root.querySelector('#touch');
    const video = lower ? RetroNds.video(canvas,lower) : RetroOutput.video(canvas), sound = RetroOutput.audio(warn);
    const unsubscribe = lib.onWarning(warn);
    const life = new AbortController();
    let game = null, opening = null, running = false, closing = null, disposed = false;
    let line = Promise.resolve(), flight = null, pending = 0, raf = 0, due = 0, epoch = 0, speed = 1, made = 0;
    const abortError = () => new DOMException(T("취소되었습니다."),'AbortError');
    const state = () => ({
      phase:disposed ? 'closed' : closing ? 'closing' : opening ? 'loading' :
        running ? 'playing' : game ? 'paused' : 'library',
      id:game?.id,system:game?.system,name:game?.name,autoProtected:!!game?.protected,
      failed:!!game?.failed,problem:game?.problem
    });
    function notify() { try { onChange(state()); } catch {} }
    const input = RetroInput.attach(root,() => running && !opening && !closing,() => pause().catch(report));
    const pen = lower && RetroNds.pen(lower,()=>game?.system==='nds' && running && !opening && !closing,life.signal);
    function report(e) { if (e.name !== 'AbortError') warn(e.message); }
    // The worker accepts one request at a time. Reserve immediately so no
    // new frame can slip between the last in-flight frame and a snapshot.
    function serial(fn) {
      pending++;
      const result = line.then(async () => {
        if (flight) await flight;
        if (game?.writing) await game.writing;
        return fn();
      }).finally(() => {
        pending--;
        if (!pending && running) { due = performance.now(); schedule(); }
      });
      line = result.then(() => {},() => {});
      return result;
    }
    function account(g) {
      if (running && g === game) {
        const now = performance.now();
        g.elapsed += Math.max(0,now-g.since);
        g.since = now;
      }
    }
    function halt() {
      if (game) account(game);
      running = false;
      epoch++;
      cancelAnimationFrame(raf);
      raf = 0;
      input.clear(); pen?.clear();
      sound.stop();
    }
    function startClock() {
      if (!game || game.failed || running || document.hidden || disposed || opening || closing) return;
      sound.start?.();
      running = true;
      due = game.since = performance.now();
      root.focus({preventScroll:true});
      schedule();
    }
    function schedule() {
      if (running && !raf && !pending && !flight) raf = requestAnimationFrame(tick);
    }
    function tick(now) {
      raf = 0;
      if (!running || pending || flight) return;
      if (document.hidden) return background();
      if (now < due-0.5) return schedule();
      const g = game, generation = epoch;
      const mask = input.sample() & g.mask;
      const extra = g.system==='nds' ? pen?.sample() : g.system==='msx'||g.system==='apple2'||g.system==='dos' ? globalThis.RetroKeyboard?.sample() ?? null : null;
      const pressed = g.system==='msx' && (mask || !!extra?.keys?.some(v=>v));
      flight = g.engine.frame(mask,extra).then(frame => {
        g.dirty = true;
        if (generation !== epoch || game !== g) return;
        if (frame.resync) { sound.stop(); if (running) sound.start?.(); }
        if (running) sound.push(frame);
        // Fast forward: the screen cannot show every picture, so it gets one of each pair. A game the
        // app itself runs (fed) is already twice as fast there, and only its newest picture comes here.
        if (frame.fed || ++made % speed === 0) video.draw(frame);
        if (g.system==='msx') onMsxFrame?.(frame,pressed,now);
        // A frame that came back after the next screen refresh leaves the game behind; up to three
        // frames of that are made up right away (below) instead of being lost, so the game and its
        // sound keep full speed on a phone whose refreshes sometimes come late (2026-12-18: SNES 93%).
        const step = 1000/frame.fps/(frame.fed ? 1 : speed);
        due = frame.resync ? performance.now()+step : Math.max(due+step,now-3*step);
        if (now >= g.nextSave) {
          // The memory of a PC takes long to pack: the engine does it beside the game and hands it over later.
          if ((g.system === 'dos' || g.system === 'nds' && g.engine.engine?.id === 'melonds') && !g.early) {
            g.early = true;
            g.nextSave = now+1000;
            return g.engine.prepare().catch(() => { g.early = false; g.nextSave = now+20000; });
          }
          g.nextSave = now+20000;
          if (writer && g.row && !g.failed && !g.protected && !g.writing && !pending) {
            const early = g.early;
            g.early = false;
            return capture(g,early);
          }
          if (g.writing) return;
          queueSave(g,'auto',g.early).then(() => { g.told = false; },e => {
            // A save that did not work is tried again each time, but said once.
            if (!g.told) report(e);
            g.told = true;
          });
          g.early = false;
        }
      }).catch(e => {
        if (game === g) { halt(); g.failed = true; g.problem = e?.message; report(e); notify(); }
      }).finally(() => {
        flight = null;
        const late = performance.now();
        if (running && !pending && !raf && late >= due+1) tick(late);
        else schedule();
      });
    }
    // Called between frames. Release the engine as soon as its independent
    // buffers are ready. Only lifecycle and user operations wait for commit.
    async function capture(g,early) {
      const start = performance.now();
      account(g);
      const elapsed = g.elapsed;
      function failed(e) {
        if (e.code === 'CONFLICT') g.protected = true;
        if (!g.told) report(e);
        g.told = true;
      }
      try {
        const copy = await g.engine.snapshot(early,true);
        const snapMs = performance.now()-start;
        g.writing = writer.save(g.row,elapsed,copy).then(({result,hashMs,storeMs}) => {
          g.row = result.value;
          g.elapsed -= elapsed;
          g.told = false;
          // Frames made since capture are still dirty, even if paused now.
          console.debug('save-ms',Math.round(snapMs),Math.round(hashMs),Math.round(storeMs));
        }).catch(failed).finally(()=>{g.writing=null;});
      } catch(e) { failed(e); }
    }
    async function persist(g,slot,early = false) {
      if (!g || game !== g) throw abortError();
      account(g);
      const auto = slot === 'auto';
      if (!g.row) throw new Error(T("게임 기록을 다시 열어 주세요. 기존 저장본을 보호했습니다."));
      const write = !auto || (g.dirty && !g.protected && !g.failed);
      if (!write && !g.elapsed) return null;
      const elapsed = g.elapsed;
      try {
        const backup = write ? await g.engine.snapshot(early) : null;
        // A save of this moment is newer than one still being packed: that one is never written over it.
        if (write && !early) later(g,auto);
        const saved = await lib.record(g.row,elapsed,write ? slot : null,backup);
        g.row = saved.value;
        g.elapsed -= elapsed;
        if (write && auto && !early) g.dirty = !saved.persistent;
        if (!saved.persistent && write) warn(T("이 저장본은 현재 탭에서만 사용할 수 있습니다."));
        return {slot:write ? slot : null,persistent:saved.persistent};
      } catch (e) {
        // The engine could not make the save: nothing was replaced, and the next one may work.
        if (auto && !e.refused) g.protected = true;
        throw e;
      }
    }
    // The save being prepared beside the game (DOS) no longer counts; the next one is due in a while.
    function later(g,wait = true) {
      g.early = false;
      if (wait) g.nextSave = performance.now()+20000;
    }
    function queueSave(g,slot,early = false) {
      // One taken earlier does not stand for one of this moment.
      const name = early ? 'early' : slot;
      if (g.saves.has(name)) return g.saves.get(name);
      const task = serial(() => persist(g,slot,early)).finally(() => g.saves.delete(name));
      g.saves.set(name,task);
      return task;
    }
    const saveAuto = g => queueSave(g,'auto');
    async function save(slot) {
      slot = String(slot);
      if (!game || opening || closing || disposed || slot === 'auto' || !lib.slots.includes(slot)) {
        throw new Error(T("수동 저장 칸과 실행 상태를 확인하세요."));
      }
      return queueSave(game,slot);
    }
    // A moment of the running game, kept by the page: taken and gone back to without stopping it.
    function live() {
      const g = game;
      if (!g || g.failed || opening || closing || disposed) throw new Error(T("실행 중인 게임이 없습니다."));
      return g;
    }
    async function mark() {
      const g = live();
      return serial(async () => {
        if (g !== game) throw abortError();
        const copy = await g.engine.snapshot(false,true);
        later(g,false);
        return copy;
      });
    }
    async function recall(copy) {
      const g = live();
      return serial(async () => {
        if (g !== game) throw abortError();
        await g.engine.load(copy);
        sound.stop();
        if (running) sound.start?.();
        g.dirty = true;
        later(g);
      });
    }
    function pause() {
      if (opening) {
        opening.resume = false;
        cancel();
      }
      halt();
      const result = game && !closing ? saveAuto(game) : Promise.resolve(null);
      notify();
      return result;
    }
    // Before leaving: stops the game and saves it. Throws when that save would be gone with this page.
    async function settle() {
      const done = await pause();
      if (done?.slot && !done.persistent) throw new Error(T("저장 공간이 부족해 진행을 저장하지 못했습니다. 공간을 비우고 다시 시도하세요."));
    }
    function resume() {
      if (!game || game.failed || opening || closing || disposed || document.hidden) return;
      void sound.unlock();
      startClock();
      notify();
    }
    function cancel() { opening?.owner.abort(); }
    function background() {
      pause().catch(report);
    }
    function listen(node,event,fn) {
      node.addEventListener(event,fn,{signal:life.signal});
    }
    for (const event of ['blur','pagehide']) listen(window,event,background);
    listen(document,'visibilitychange',() => { if (document.hidden) background(); });
    listen(document,'freeze',background);
    listen(window,'orientationchange',input.clear);
    listen(window,'resize',input.clear);

    function close({keepFrame = false} = {}) {
      if (closing) return closing;
      cancel();
      halt();
      sound.close();
      closing = serial(async () => {
        const g = game;
        try { if (g) return await persist(g,'auto'); }
        finally {
          g?.engine.close();
          writer?.close();
          game = null;
          if (!keepFrame) video.clear();
        }
      }).finally(() => { closing = null; notify(); });
      notify();
      return closing;
    }
    function dispose() {
      disposed = true;
      life.abort();
      input.dispose();
      unsubscribe();
      return close();
    }
    // Starts the running game again with what it has saved; list: a DOS game asks which program to start.
    function reset(list = false) {
      const g = game;
      if (!g || g.failed || closing || disposed) return Promise.reject(new Error(T("실행 중인 게임이 없습니다.")));
      return serial(async () => { if (g === game) { await g.engine.reset(list); g.dirty = true; later(g); } });
    }
    function restore(slot,options = {}) {
      if (!game || closing || disposed) return Promise.reject(new Error(T("실행 중인 게임이 없습니다.")));
      return start(game.entry,{...options,confirm:true,expected:game.row,slot:String(slot)});
    }
    async function prepare(cart,entry,options,signal,taking,kept) {
      const slot = String(options.slot ?? 'auto');
      const restart = options.restart === true;
      let row, backup, engine, reading = !restart;
      const ensure = () => { if (signal.aborted) throw abortError(); };
      const stop = () => engine?.close();
      signal.addEventListener('abort',stop,{once:true});
      try {
        if (restart) row = options.fromStart ? await lib.beforeStart(cart) : await lib.get(cart);
        else {
          ({row,backup} = await lib.load(cart,slot));
          if (!backup && slot !== 'auto') throw new Error(T("비어 있는 저장 칸입니다."));
        }
        reading = false;
        ensure();
        if (options.hardware && !kept) throw new Error(T("저장에 실패했습니다."));
        globalThis.RetroDiscGame?.select(cart.system,backup,options.hardware,options.hardware ? kept.sram : null);
        taking();
        engine = await RetroEngines.takeCartridge(cart,entry,{signal,backup});
        ensure();
        const frame = await engine.frame(0);
        ensure();
        const migrated = cart.system === 'nds' && backup?.engine === 'skyemu@e339dc73ef72-v1' && engine.engine?.id === 'melonds';
        return {row,engine,frame,migrated,protect:!!row?.slots.auto && (options.protectAuto || restart || slot !== 'auto') &&
          options.replaceAuto !== true};
      } catch (e) {
        stop();
        ensure();
        if (reading || backup) {
          throw Object.assign(new Error(T("이어하기 실패 · 기존 저장은 유지됩니다. 처음부터 시작하거나 취소하세요.")),
            {code:'RESTORE',cause:e});
        }
        throw e;
      } finally { signal.removeEventListener('abort',stop); }
    }
    // The app's core holds one game: the one that did not open had already taken this one's place.
    async function putBack(g,cart,kept) {
      g.engine.close();
      try {
        if (!kept) throw new Error();
        globalThis.RetroDiscGame?.select(cart.system,kept);
        g.engine = await RetroEngines.takeCartridge(cart,g.entry,{backup:kept});
        g.dirty = true;
        later(g);
      } catch {
        g.failed = true;
        warn(T("게임이 멈췄습니다. 저장된 기록은 그대로입니다. 메뉴에서 다시 시작하거나 목록으로 돌아가세요."));
      }
    }
    async function start(entry,options = {}) {
      const {signal,expected,confirm,onProgress} = options;
      if (signal?.aborted || disposed || closing || document.hidden) throw abortError();
      const ticket = {owner:new AbortController(),resume:opening?.resume ?? running};
      cancel();
      opening = ticket;
      halt();
      const stop = () => ticket.owner.abort();
      signal?.addEventListener('abort',stop,{once:true});
      const token = ticket.owner.signal;
      function ensure() {
        if (token.aborted || opening !== ticket || closing || disposed || document.hidden) throw abortError();
      }
      const task = serial(async () => {
        let next, cart, kept = null, taken = false, same = false;
        const old = game;
        try {
          ensure();
          cart = await RetroCarts.read(entry,{signal:token,confirm,onProgress});
          ensure();
          if (expected && (cart.id !== expected.id || cart.system !== expected.system)) {
            throw new Error(T("목록의 게임과 파일이 다릅니다. 같은 게임을 다시 선택하세요."));
          }
          // Never overwrite the very slot the user is trying to recover.
          same = !!old && old.id === cart.id && old.system === cart.system;
          if (old?.row && !same && !old.failed) await persist(old,'auto');
          ensure();
          if (same && old.engine.single && !old.failed) kept = await old.engine.snapshot().catch(() => null);
          ensure();
          next = await prepare(cart,entry,options,token,() => { taken = !!old?.engine.single && same && !old.failed; },kept);
          ensure();
          // The worker's open signal no longer owns it after the first frame.
          // Hold both sessions while the metadata transaction can still abort.
          const discard = () => next.engine.close();
          token.addEventListener('abort',discard,{once:true});
          let row;
          try {
            row = (await lib.begin(cart,next.row,token)).value;
          } finally {
            token.removeEventListener('abort',discard);
          }
          ensure();
          const {system,id,name} = cart;
          const features = RetroEngines.inspect(system).features;
          const mask = features.input.reduce((m,k) => m | RetroEngines.keys[k],0);
          const accepted = {entry,system,id,name,mask,row,engine:next.engine,
            elapsed:same ? old.elapsed : 0,dirty:true,protected:next.protect,
            saves:new Map(),nextSave:performance.now()+20000};
          // No await across the visual commit. The previous worker is live
          // through validation, restore, and the first actual video frame.
          video.blend?.(['gba','gb','gbc'].includes(system));
          video.draw(next.frame);
          game = accepted;
          globalThis.RetroDiscGame?.remember();
          opening = null;
          old?.engine.close();
          startClock();
          if (accepted.protected) warn(T("기존 이어하기를 보호 중입니다. 진행 상황은 수동 저장해 주세요."));
          notify();
          return {system,id,name,migrated:next.migrated};
        } catch (e) {
          if (next && next.engine !== game?.engine) next.engine.close();
          if (taken && game === old) await putBack(old,cart,kept);
          if (same && e.code === 'RESTORE' && String(options.slot ?? 'auto') === 'auto') {
            old.protected = true;
          }
          if (opening === ticket) {
            opening = null;
            if (!old) sound.close();
            if (ticket.resume && old && !old.failed) startClock();
            notify();
          }
          if (token.aborted) throw abortError();
          throw e;
        } finally { signal?.removeEventListener('abort',stop); }
      });
      notify();
      return task;
    }
    // A game on several discs (PlayStation): the one in the drive is changed here.
    function options() {
      const g = game, discs = g?.engine.discs?.();
      if (!(discs?.count > 1) || opening || closing || disposed) return [];
      return [{label:T("디스크"),value:String(discs.index),second:discs.second,
        // A home computer has one more, empty: for games that save on a disk of the player's own.
        choices:Array.from({length:discs.count},(_,i) => [String(i),['msx','apple2'].includes(g.system) && i === discs.count-1 ? T("빈 디스크") : globalThis.RetroDiscGame?.discName?.(i) ?? T("{0}번 디스크", [i+1])]),
        note:T("게임이 다음 디스크를 넣으라고 할 때 바꾸세요."),
        set(v,drive=0) {
          // true: the disc is in.
          return serial(async () => { if (g !== game) return false; const index=+v;
            if (!Number.isInteger(index) || index<0 || index>=discs.count || drive && g.system!=='apple2') return false;
            await g.engine.disc(index+(drive?256:0));
            const after=g.engine.discs();
            if ((drive?after.second:after.index)!==index) return false;
            g.dirty = true; later(g); return true; }).catch(e => { report(e); return false; });
        }}];
    }
    return Object.freeze({start,restore,reset,cancel,save,mark,recall,pause,settle,resume,close,dispose,state,options,
      effect:video.effect,mute:sound.mute,
      // 1, or 2 for fast forward.
      speed(v) { speed = v; due = performance.now(); sound.fast(v > 1); },
      unlockAudio:() => !disposed && !closing && !document.hidden && sound.unlock()});
  }
  globalThis.RetroPlayer = Object.freeze({create});
})();
