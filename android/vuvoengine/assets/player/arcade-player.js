(() => {
  'use strict';
  // RetroArcadePlayer: one arcade game at a time in the app's play area, with the same
  // calls as RetroPlayer (player.js) so app.js can drive either.
  //   const p = RetroArcadePlayer.create({root,host,onChange,onWarning});
  //   p.unlockAudio(); await p.start({arcade:true,result,title},{signal,expected,onProgress,slot,restart});
  //   p.pause(); p.resume(); await p.save(1); await p.close();
  // The game is RetroArcade.assemble(result) run by RetroMame (cores/arcade). The user's ZIPs
  // stay in this window; the library keeps the game id (engine, board, set and file contents),
  // its name, play time and saved states. A saved state is MAME's own state behind the
  // engine's header, stored with its SHA-256: a state whose bytes changed is refused before
  // it reaches the engine, and the stored copy is left as it was.
  const ENGINE = RetroEngines.inspect('arcade').engine;
  const VERSION = ENGINE.id+'@'+ENGINE.version;
  // The page runs MAME itself (no worker); this registration only marks the entry available.
  RetroEngines.register(ENGINE.id,ENGINE.version,() => { throw new Error(T("아케이드 게임은 아케이드 재생기로 엽니다.")); });
  const K = RetroEngines.keys;
  // App buttons -> MAME player 1 inputs. Coin is Select, start is Start, 1-6 are A B X Y L R.
  const MAP = [[K.Up,'up'],[K.Down,'down'],[K.Left,'left'],[K.Right,'right'],[K.Select,'coin1'],[K.Start,'start1'],
    [K.A,'button1'],[K.B,'button2'],[K.X,'button3'],[K.Y,'button4'],[K.L,'button5'],[K.R,'button6']];
  const BUTTONS = [K.A,K.B,K.X,K.Y,K.L,K.R];
  const buttonsOf = n => Math.max(0,Math.min(6,Number(n) || 0));
  const maskOf = n => K.Up | K.Down | K.Left | K.Right | K.Select | K.Start |
    BUTTONS.slice(0,buttonsOf(n)).reduce((m,b) => m | b,0);
  // SHA-256 of saved states and the example: the browser's own where it offers one (a file://
  // page may not), otherwise the engine's plain implementation. Same digest either way.
  async function sha256(bytes) {
    if (globalThis.crypto?.subtle) {
      try {
        const d = new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
        return Array.from(d,b => b.toString(16).padStart(2,'0')).join('');
      } catch {}
    }
    return RetroMame.sha256js(bytes);
  }
  const SAVE_WHY = T("이 기판은 에뮬레이터(MAME 0.244)에서 상태 저장을 지원하지 않습니다. 게임을 닫으면 진행이 남지 않습니다.");

  function create({root,host,onChange = () => {},onWarning = () => {}}) {
    const lib = RetroLibrary, writer = lib.automatic?.();
    const warn = message => { try { onWarning(message); } catch {} };
    const life = new AbortController();
    let game = null, opening = null, running = false, closing = null, disposed = false;
    let muted = false, held = 0, held2 = 0, line = Promise.resolve(), wantAudio = false; let speed = 1;
    const abortError = () => new DOMException(T("취소되었습니다."),'AbortError');
    const state = () => ({
      phase:disposed ? 'closed' : closing ? 'closing' : opening ? 'loading' :
        running ? 'playing' : game ? 'paused' : 'library',
      id:game?.id,system:game ? 'arcade' : undefined,name:game?.name,autoProtected:!!game?.protected,
      canSave:!!game?.canSave,saveWhy:game && !game.canSave ? SAVE_WHY : '',buttons:game?.buttons ?? 0,
      failed:!!game?.failed,problem:game?.problem ?? null
    });
    function notify() { try { onChange(state()); } catch {} }
    const input = RetroInput.attach(root,() => running && !opening && !closing,() => pause().catch(report));
    function report(e) { if (e?.name !== 'AbortError') warn(e.message); }
    function serial(fn) {
      const result = line.then(fn);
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
    // Keys go up on the board before the game stops; nothing stays held across pauses.
    function letGo() {
      held = held2 = 0;
      input.clear();
      try { if (game?.session.state === 'running' || game?.session.state === 'paused') game.session.release(); } catch {}
    }
    function halt() {
      if (game) account(game);
      running = false;
      letGo();
      try { if (game?.session.state === 'running') game.session.pause(); } catch {}
    }
    function beforeFrame(session) {
      if (!running || game?.session !== session) return;
      const g = game;
      if (document.hidden) return background();
      if (g.session.state !== 'running') return lost(g);
      const mask = input.sample() & g.mask, changed = mask ^ held;
      const two=(globalThis.VuvoPads?.mask(1)||0)&g.mask&~(K.L|K.R),diff=two^held2;
      if (changed||diff) {
        try {
          for (const [bit,name] of MAP) if (changed & bit) g.session.press(name,!!(mask & bit));
          for(const [bit,name] of MAP)if(diff&bit)
            g.session.press(name==='coin1'?'coin2':name==='start1'?'start2':'p2'+name,!!(two&bit));
          held2=two;
          held = mask;
        } catch (e) { return lost(g,e); }
      }
      const now = performance.now();
      g.dirty = true;
      if (now >= g.nextSave) {
        g.nextSave = now+20000;
        if (g.canSave && !g.writing) {
          // Keep the next pause/exit save distinct from the running snapshot.
          g.writing = serial(()=>persist(g,'auto',true)).catch(report).finally(()=>{g.writing=null;});
        }
      }
    }
    function startClock() {
      if (!game || game.failed || running || document.hidden || disposed || opening || closing) return;
      try { game.session.resume(); game.session.setSpeed(speed); } catch (e) { return lost(game,e); }
      running = true;
      game.since = performance.now();
      root.focus({preventScroll:true});
      if (wantAudio) resumeAudio();
    }
    // The engine stopped on its own (its own error or exit): keep what is saved, say why.
    function lost(g,e) {
      if (game !== g || g.failed) return;
      halt();
      g.failed = true;
      g.problem = g.problem ?? e?.arcade ?? null;
      warn(T("아케이드 게임이 멈췄습니다. 저장된 기록은 그대로입니다. 목록으로 돌아가 다시 열어 주세요."));
      notify();
    }
    async function persist(g,slot,periodic = false) {
      if (!g || game !== g) throw abortError();
      account(g);
      const auto = slot === 'auto';
      if (!g.row) throw new Error(T("게임 기록을 다시 열어 주세요. 기존 저장본을 보호했습니다."));
      const write = g.canSave && (!auto || (g.dirty !== false && !g.protected && !g.failed));
      if (!write && !auto) throw new Error(SAVE_WHY);
      if (!write && !g.elapsed) return null;
      const elapsed = g.elapsed;
      try {
        let snap = null;
        const offload = periodic && writer && write;
        if (write) {
          const state = await g.session.snapshot();
          snap = {system:'arcade',engine:VERSION,romHash:g.id,checksum:offload ? null : await sha256(state),state,sram:new Uint8Array(0)};
        }
        const saved = offload ? (await writer.save(g.row,elapsed,snap)).result :
          await lib.record(g.row,elapsed,write ? slot : null,snap);
        g.row = saved.value;
        g.elapsed -= elapsed;
        if (write && auto && !periodic) g.dirty = !saved.persistent;
        if (!saved.persistent && write) warn(T("이 저장본은 현재 탭에서만 사용할 수 있습니다."));
        return {slot:write ? slot : null,persistent:saved.persistent};
      } catch (e) {
        if (auto && (!periodic || e.code === 'CONFLICT')) g.protected = true;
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
      if (!game.canSave) throw new Error(SAVE_WHY);
      if (game.failed) throw new Error(T("멈춘 게임은 저장할 수 없습니다. 기존 저장본은 그대로입니다."));
      return queueSave(game,slot);
    }
    // A moment of the running game, kept by the page: taken and gone back to without stopping it.
    function live() {
      const g = game;
      if (!g || g.failed || opening || closing || disposed) throw new Error(T("실행 중인 게임이 없습니다."));
      if (!g.canSave) throw new Error(SAVE_WHY);
      return g;
    }
    async function mark() {
      const g = live();
      return serial(async () => {
        if (g !== game) throw abortError();
        return {system:'arcade',state:await g.session.snapshot(),sram:new Uint8Array(0)};
      });
    }
    async function recall(copy) {
      const g = live();
      return serial(async () => {
        if (g !== game) throw abortError();
        await g.session.restore(copy.state);
        g.dirty = true;
        g.nextSave = performance.now()+20000;
      });
    }
    function pause() {
      if (opening) cancel();
      halt();
      const g = game;
      const result = g && !closing && !g.failed ? saveAuto(g) : Promise.resolve(null);
      notify();
      return result;
    }
    // Before leaving, as in player.js.
    async function settle() {
      const done = await pause();
      if (done?.slot && !done.persistent) throw new Error(T("저장 공간이 부족해 진행을 저장하지 못했습니다. 공간을 비우고 다시 시도하세요."));
    }
    function resume() {
      if (!game || game.failed || opening || closing || disposed || document.hidden) return;
      startClock();
      notify();
    }
    function cancel() { opening?.owner.abort(); }
    function background() { if (game || opening) pause().catch(report); }
    const listen = (node,event,fn) => node.addEventListener(event,fn,{signal:life.signal});
    for (const event of ['blur','pagehide']) listen(window,event,background);
    listen(document,'visibilitychange',() => { if (document.hidden) background(); });
    listen(document,'freeze',background);
    listen(window,'orientationchange',letGo);
    listen(window,'resize',letGo);
    // Browsers start sound only from a user action: the first tap or key in the game resumes it.
    function resumeAudio() {
      const s = game?.session;
      if (!s || s.state === 'closed' || s.state === 'failed') return false;
      try { s.setVolume(muted ? 0 : 1); Promise.resolve(s.resumeAudio()).catch(() => {}); } catch {}
      return true;
    }
    for (const event of ['pointerdown','keydown']) listen(root,event,() => { if (game && wantAudio) resumeAudio(); });

    function close({keepFrame = false} = {}) {
      if (closing) return closing;
      cancel();
      halt();
      closing = serial(async () => {
        const g = game;
        try { if (g?.row && !g.failed) return await persist(g,'auto'); }
        finally {
          try { g?.session.close(); } catch {}
          writer?.close();
          game = null;
          if (!keepFrame) host.style.removeProperty('--frame-ratio');
        }
      }).finally(() => { closing = null; notify(); });
      notify();
      return closing;
    }
    function dispose() {
      disposed = true;
      life.abort();
      input.dispose();
      return close();
    }
    async function prepare(cart,options,signal) {
      const slot = String(options.slot ?? 'auto');
      if (options.restart === true) return {row:options.fromStart ? await lib.beforeStart(cart) : await lib.get(cart),backup:null};
      let loaded;
      try { loaded = await lib.load(cart,slot); }
      catch (e) { throw Object.assign(new Error(T("이어하기 실패 · 기존 저장은 유지됩니다. 처음부터 시작하거나 취소하세요.")),{code:'RESTORE',cause:e}); }
      if (signal.aborted) throw abortError();
      if (!loaded.backup && slot !== 'auto') throw new Error(T("비어 있는 저장 칸입니다."));
      // The stored bytes must be the bytes that were saved: nothing changed is ever restored.
      if (loaded.backup && await sha256(loaded.backup.state) !== loaded.backup.checksum) {
        throw Object.assign(new Error(T("저장본이 손상되었습니다. 저장본은 지우지 않고 그대로 두었습니다. 처음부터 시작하거나 다른 칸을 불러오세요.")),
          {code:'RESTORE'});
      }
      return loaded;
    }
    async function start(entry,options = {}) {
      const {signal,expected,onProgress} = options;
      if (signal?.aborted || disposed || closing || document.hidden) throw abortError();
      if (!entry?.arcade || !entry.result) throw new Error(T("목록에서 아케이드 게임을 다시 선택하세요."));
      const ticket = {owner:new AbortController()};
      cancel();
      opening = ticket;
      halt();
      const stop = () => ticket.owner.abort();
      signal?.addEventListener('abort',stop,{once:true});
      const token = ticket.owner.signal;
      const ensure = () => {
        if (token.aborted || opening !== ticket || closing || disposed || document.hidden) throw abortError();
      };
      const task = serial(async () => {
        let session = null;
        const old = game;
        try {
          ensure();
          const built = await RetroArcade.assemble(entry.result,{signal:token,onProgress});
          ensure();
          if (expected && (built.id !== expected.id || expected.system !== 'arcade')) {
            throw new Error(T("기록과 다른 게임입니다. 처음 사용한 ZIP 파일들을 다시 선택하세요."));
          }
          const cart = {system:'arcade',id:built.id,name:entry.title || built.title || built.set};
          const same = !!old && old.id === cart.id;
          if (old?.row && !same && !old.failed) await persist(old,'auto');
          ensure();
          const {row,backup} = await prepare(cart,options,token);
          ensure();
          // One arcade engine runs at a time: the previous game ends before this one opens.
          if (old) {
            try { old.session.close(); } catch {}
            if (game === old) game = null;
          }
          // The engine sizes its screen from where it starts, so it starts in a laid-out place
          // off screen (the play area is still hidden while loading), then moves into the play area.
          const stage = document.createElement('div');
          stage.className = 'arcadeStage';
          stage.setAttribute('aria-hidden','true');
          document.body.append(stage);
          try {
            session = await RetroMame.open({base:'engine/',host:stage,game:built,signal:token,beforeFrame,
              onStatus:(s,d) => {
                if (!session || game?.session !== session) return;
                if (s === 'failed' || (running && (s === 'exited' || s === 'closed'))) lost(game,{arcade:d?.problem});
              }});
            ensure();
            // Do not run the board while an existing progress slot or library row is opening.
            session.pause();
            host.append(session.canvas);
          } finally { stage.remove(); }
          if (backup) {
            try { await session.restore(backup.state); }
            catch (e) { throw Object.assign(new Error(T("이어하기 실패 · 기존 저장은 유지됩니다. 처음부터 시작하거나 취소하세요.")),{code:'RESTORE',cause:e}); }
          }
          ensure();
          const next = (await lib.begin(cart,row,token)).value;
          ensure();
          const buttons = buttonsOf(entry.result.input?.buttons);
          const canSave = built.save === true;
          game = {entry,id:cart.id,name:cart.name,row:next,session,mask:maskOf(buttons),buttons,canSave,
            elapsed:same ? old.elapsed : 0,protected:!!next.slots?.auto && (options.protectAuto || options.restart === true || String(options.slot ?? 'auto') !== 'auto') &&
              options.replaceAuto !== true,saves:new Map(),nextSave:performance.now()+20000,failed:false,problem:null,
            findings:session.findings(),example:!!entry.example};
          const c = session.canvas;
          if (c.width > 1 && c.height > 1) host.style.setProperty('--frame-ratio',String(c.height / c.width));
          opening = null;
          session.setVolume(muted ? 0 : 1);
          startClock();
          if (game.protected) warn(T("기존 이어하기를 보호 중입니다. 진행 상황은 수동으로 저장해 주세요."));
          notify();
          return {system:'arcade',id:cart.id,name:cart.name,findings:game.findings,canSave};
        } catch (e) {
          if (session && game?.session !== session) { try { session.close(); } catch {} }
          if (opening === ticket) { opening = null; notify(); }
          if (token.aborted) throw abortError();
          throw e;
        } finally { signal?.removeEventListener('abort',stop); }
      });
      notify();
      return task;
    }
    function restore(slot,options = {}) {
      if (!game || closing || disposed) return Promise.reject(new Error(T("실행 중인 게임이 없습니다.")));
      return start(game.entry,{...options,expected:{system:'arcade',id:game.id},slot:String(slot)});
    }
    return Object.freeze({start,restore,cancel,save,mark,recall,pause,settle,resume,close,dispose,state,
      effect:value => { host.dataset.effect = value; },
      speed(v) { speed = v; try { game?.session.setSpeed(v); } catch {} },
      mute:flag => { muted = !!flag; try { game?.session.setVolume(muted ? 0 : 1); } catch {} },
      unlockAudio:() => {
        if (disposed || closing || document.hidden) return false;
        wantAudio = true;
        return game ? resumeAudio() : true;
      },
      // Read-only details of the running game for the screen (the board's own file report).
      details:() => game && Object.freeze({findings:game.findings,example:game.example,buttons:game.buttons})});
  }
  globalThis.RetroArcadePlayer = Object.freeze({create,version:VERSION,sha256});
})();
