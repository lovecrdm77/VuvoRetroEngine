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
  function create({root,canvas,onChange = () => {},onWarning = () => {}}) {
    const lib = RetroLibrary;
    const warn = message => { try { onWarning(message); } catch {} };
    const lower=root.querySelector('#touch');
    const video = lower ? RetroNds.video(canvas,lower) : RetroOutput.video(canvas), sound = RetroOutput.audio(warn);
    const unsubscribe = lib.onWarning(warn);
    const life = new AbortController();
    let game = null, opening = null, running = false, closing = null, disposed = false;
    let line = Promise.resolve(), flight = null, pending = 0, raf = 0, due = 0, epoch = 0;
    const abortError = () => new DOMException(T("취소되었습니다."),'AbortError');
    const state = () => ({
      phase:disposed ? 'closed' : closing ? 'closing' : opening ? 'loading' :
        running ? 'playing' : game ? 'paused' : 'library',
      id:game?.id,system:game?.system,name:game?.name,autoProtected:!!game?.protected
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
      flight = g.engine.frame(mask,g.system==='nds'?pen?.sample():null).then(frame => {
        g.dirty = true;
        if (generation !== epoch || game !== g) return;
        video.draw(frame);
        sound.push(frame);
        // A frame that came back after the next screen refresh leaves the game behind; up to three
        // frames of that are made up right away (below) instead of being lost, so the game and its
        // sound keep full speed on a phone whose refreshes sometimes come late (2026-12-18: SNES 93%).
        const step = 1000/frame.fps;
        due = Math.max(due+step,now-3*step);
        if (now >= g.nextSave) {
          g.nextSave = now+20000;
          saveAuto(g).catch(report);
        }
      }).catch(e => {
        if (game === g) { halt(); g.failed = true; report(e); notify(); }
      }).finally(() => {
        flight = null;
        const late = performance.now();
        if (running && !pending && !raf && late >= due+1) tick(late);
        else schedule();
      });
    }
    async function persist(g,slot) {
      if (!g || game !== g) throw abortError();
      account(g);
      const auto = slot === 'auto';
      if (!g.row) throw new Error(T("게임 기록을 다시 열어 주세요. 기존 저장본을 보호했습니다."));
      const write = !auto || (g.dirty && !g.protected && !g.failed);
      if (!write && !g.elapsed) return null;
      const elapsed = g.elapsed;
      try {
        const backup = write ? await g.engine.snapshot() : null;
        const saved = await lib.record(g.row,elapsed,write ? slot : null,backup);
        g.row = saved.value;
        g.elapsed -= elapsed;
        if (write && auto) g.dirty = false;
        if (!saved.persistent && write) warn(T("이 저장본은 현재 탭에서만 사용할 수 있습니다."));
        return {slot:write ? slot : null,persistent:saved.persistent};
      } catch (e) {
        if (auto) g.protected = true;
        throw e;
      }
    }
    function queueSave(g,slot) {
      if (g.saves.has(slot)) return g.saves.get(slot);
      const task = serial(() => persist(g,slot)).finally(() => g.saves.delete(slot));
      g.saves.set(slot,task);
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

    function close() {
      if (closing) return closing;
      cancel();
      halt();
      sound.close();
      closing = serial(async () => {
        const g = game;
        try { if (g) return await persist(g,'auto'); }
        finally {
          g?.engine.close();
          game = null;
          video.clear();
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
    function restore(slot,options = {}) {
      if (!game || closing || disposed) return Promise.reject(new Error(T("실행 중인 게임이 없습니다.")));
      return start(game.entry,{...options,confirm:true,expected:game.row,slot:String(slot)});
    }
    async function prepare(cart,entry,options,signal) {
      const slot = String(options.slot ?? 'auto');
      const restart = options.restart === true;
      let row, backup, engine, reading = !restart;
      const ensure = () => { if (signal.aborted) throw abortError(); };
      const stop = () => engine?.close();
      signal.addEventListener('abort',stop,{once:true});
      try {
        if (restart) row = await lib.get(cart);
        else {
          ({row,backup} = await lib.load(cart,slot));
          if (!backup && slot !== 'auto') throw new Error(T("비어 있는 저장 칸입니다."));
        }
        reading = false;
        ensure();
        engine = await RetroEngines.takeCartridge(cart,entry,{signal,backup});
        ensure();
        const frame = await engine.frame(0);
        ensure();
        return {row,engine,frame,protect:!!row?.slots.auto && (restart || slot !== 'auto') &&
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
        let next, same = false;
        const old = game;
        try {
          ensure();
          const cart = await RetroCarts.read(entry,{signal:token,confirm,onProgress});
          ensure();
          if (expected && (cart.id !== expected.id || cart.system !== expected.system)) {
            throw new Error(T("목록의 게임과 파일이 다릅니다. 같은 게임을 다시 선택하세요."));
          }
          // Never overwrite the very slot the user is trying to recover.
          same = !!old && old.id === cart.id && old.system === cart.system;
          if (old?.row && !same) await persist(old,'auto');
          ensure();
          next = await prepare(cart,entry,options,token);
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
          opening = null;
          old?.engine.close();
          startClock();
          if (accepted.protected) warn(T("기존 이어하기를 보호 중입니다. 진행 상황은 수동 저장해 주세요."));
          notify();
          return {system,id,name};
        } catch (e) {
          if (next && next.engine !== game?.engine) next.engine.close();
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
    return Object.freeze({start,restore,cancel,save,pause,resume,close,dispose,state,
      effect:video.effect,mute:sound.mute,
      unlockAudio:() => !disposed && !closing && !document.hidden && sound.unlock()});
  }
  globalThis.RetroPlayer = Object.freeze({create});
})();
