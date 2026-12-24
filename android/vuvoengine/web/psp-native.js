// VuvoRetro Engine - PSP games behind the same calls as the other players (player.js, arcade-player.js).
// Copyright (C) 2026 GNSOFTECH. GNU General Public License 2.0 or later.
//   const p = RetroPspNative.create({root,host,stick,onChange,onWarning,onMenu});
//   await p.start({psp:true,title},{signal,onProgress,slot,restart}); p.pause(); p.resume(); await p.save(1); await p.close();
// PPSSPP runs the game in this app and draws it under this see-through page (PspActivity). It keeps
// its own save files: the page's slots are PPSSPP save states, the game's own saves stay its own.
(() => {
  'use strict';
  const app = globalThis.VuvoRetroEngine;
  let here = false;
  try { here = !!app?.psp?.(); } catch {}
  const wait = ms => new Promise(done => setTimeout(done,ms));
  const read = () => { try { return JSON.parse(app.pspState()); } catch { return {phase:'boot'}; } };
  const slots = () => { try { return JSON.parse(app.pspSlots()); } catch { return {}; } };
  // One request to PPSSPP, until it answers.
  async function answered(id) {
    for (let i = 0; i < 1200; i++) {
      const a = app.pspAnswer(id);
      if (a === 'ok') return;
      if (a) throw new Error(a.slice(3));
      await wait(i < 20 ? 16 : 50);
    }
    throw new Error('timeout');
  }
  const ask = (what,value = '') => answered(app.pspAsk(what,String(value)));
  const aborted = () => new DOMException(T("취소되었습니다."),'AbortError');

  function create({root,host,stick,onChange = () => {},onWarning = () => {},onMenu = () => {}}) {
    if (here) document.documentElement.classList.add('psp');
    let muted = false, revision = 0;
    let game = null, opening = false, running = false, closing = null, protect = false, failed = false, kept = null;
    let last = '', point = [0,0], boots = 0;
    const state = () => ({phase:closing ? 'closing' : opening ? 'loading' : running ? 'playing' : game ? 'paused' : 'library',
      id:game?.id,system:game ? 'psp' : undefined,name:game?.name,autoProtected:protect,canSave:!!game && !failed,
      saveWhy:'',failed,problem:null,effect:game ? read().effect : undefined});
    const notify = () => { try { onChange(state()); } catch {} };
    const report = e => { if (e?.name !== 'AbortError') onWarning(e.message); };
    const input = here ? RetroInput.attach(root,() => running && !opening && !closing,() => pause().catch(report)) : null;
    function keep(on) { protect = on; app.pspKeepAuto(on); }
    function send(mask,x,y) {
      const now = mask+','+x.toFixed(2)+','+y.toFixed(2);
      if (now === last) return;
      last = now;
      app.pspInput(mask,x,y);
    }
    function loop() {
      if (!running) return;
      const [x,y]=VuvoPads.analog;
      send(input.sample(),point[0]||x,point[1]||-y);
      requestAnimationFrame(loop);
    }
    function rest() {
      point = [0,0];
      last = '';
      input?.clear();
      knob();
    }
    // The stick: the knob follows the thumb to the edge, the game gets -1 to 1 (up is +1).
    let finger = null;
    function knob() {
      const dot = stick.firstElementChild;
      dot.style.translate = (point[0]*32)+'% '+(-point[1]*32)+'%';
      stick.classList.toggle('held',finger !== null);
    }
    function steer(e) {
      const r = stick.getBoundingClientRect(), reach = r.width*0.36;
      let x = (e.clientX-(r.left+r.width/2))/reach, y = -(e.clientY-(r.top+r.height/2))/reach;
      const far = Math.hypot(x,y);
      if (far > 1) { x /= far; y /= far; }
      else if (far < 0.12) x = y = 0;
      point = [x,y];
      knob();
    }
    function drop(e) {
      if (e.pointerId !== finger) return;
      finger = null;
      point = [0,0];
      knob();
    }
    if (here) {
      stick.addEventListener('pointerdown',e => {
        if (!running || finger !== null) return;
        e.preventDefault();
        e.stopPropagation();
        finger = e.pointerId;
        stick.setPointerCapture(finger);
        steer(e);
      });
      stick.addEventListener('pointermove',e => { if (e.pointerId === finger) { e.stopPropagation(); steer(e); } });
      for (const type of ['pointerup','pointercancel','lostpointercapture']) stick.addEventListener(type,drop);
      // PPSSPP draws the picture where the page's play area is.
      const place = () => {
        const r = host.getBoundingClientRect(), w = innerWidth, h = innerHeight;
        if (!game || r.width < 2 || r.height < 2 || !w || !h) return;
        const want = Math.min(r.width,r.height*480/272), whole = Math.min(w,h*480/272);
        // The scenery (skins.css) leaves this part of the page open.
        const x = r.left+(r.width-want)/2, tall = want*272/480, y = r.top+(r.height-tall)/2;
        for (const [name,at] of [['--x1',x],['--y1',y],['--x2',x+want],['--y2',y+tall]]) root.style.setProperty(name,at.toFixed(2)+'px');
        app.pspPlace((r.left+r.width/2)/w,(r.top+r.height/2)/h,Math.min(1,want/whole));
      };
      new ResizeObserver(place).observe(host);
      addEventListener('resize',() => requestAnimationFrame(place));
      create.place = place;
      document.addEventListener('visibilitychange',() => { if (document.hidden) stopped(); });
      // PPSSPP stops by itself when the screen goes away, when the game fails or when a gamepad asks for the menu.
      setInterval(() => {
        if (!game || opening || closing || failed) return;
        const s = read();
        if (s.phase === 'stopped') {
          failed = true;
          running = false;
          rest();
          onWarning(T("게임이 멈췄습니다. 저장된 기록은 그대로입니다. 메뉴에서 다시 시작하거나 목록으로 돌아가세요."));
          return notify();
        }
        if (s.paused && running) stopped();
        if (s.menu) onMenu();
      },250);
    }
    function stopped() {
      revision++;
      app.pspAudio?.(false);
      if (!running) return;
      running = false;
      rest();
      notify();
    }
    async function booted(signal,onProgress,after) {
      const began = performance.now();
      for (;;) {
        if (signal?.aborted) throw aborted();
        const s = read();
        if (s.phase === 'error') throw new Error(T("PSP 게임을 열지 못했습니다. 파일이 온전한지 확인하세요. ({0})", [String(s.error).slice(0,160)]));
        if (s.phase !== 'boot' && s.boots > after) { boots = s.boots; return s; }
        const t = performance.now()-began;
        if (t > 90000) throw new Error(T("PSP 게임이 시작되지 않았습니다. VuvoRetro에서 다시 열어 주세요."));
        // The time is not known: the bar slows down towards the end.
        onProgress?.({phase:'read',loaded:Math.round(100*(1-Math.exp(-t/2500))),total:100});
        await wait(60);
      }
    }
    function play() {
      if (document.hidden || closing) return;
      if (!muted) app.pspAudio?.(true);
      running = true;
      kept = null;
      last = '';
      root.focus({preventScroll:true});
      requestAnimationFrame(loop);
    }
    async function start(entry,{signal,onProgress,slot = 'auto',fromStart = false,restart = false,replaceAuto = false,protectAuto = false} = {}) {
      if (!here) throw new Error(T("PSP 게임은 VuvoRetro에서 다시 열어 주세요."));
      slot = String(slot);
      const rev = ++revision;
      app.pspAudio?.(false);
      opening = true;
      running = false;
      rest();
      notify();
      try {
        let s, notice = '';
        const fresh = !game;
        if (fresh) {
          // The continue save, if there is one, is loaded by PPSSPP right after the start.
          s = await booted(signal,onProgress,0);
          game = {id:s.prefix || 'psp',name:entry.title || 'PSP'};
          if (fromStart && slots().auto) {
            if (s.restoreFailed) throw new Error(T('이어하기를 보관하지 못했습니다.'));
            await answered(app.pspSlot('save','before'));
          }
          if (s.restoreFailed && !restart) throw Object.assign(new Error(T("이어하기 실패 · 기존 저장은 유지됩니다. 처음부터 시작하거나 취소하세요.")),{code:'RESTORE'});
        }
        if (restart || failed && slot === 'auto' && !slots().auto) {
          await ask('reset');
          s = await booted(signal,onProgress,boots);
        } else if (slot !== 'auto' || failed || !fresh && slots().auto) {
          // Also the continue save, once the game runs: it is an older moment the player asked for.
          if (!slots()[slot]) throw new Error(T("비어 있는 저장 칸입니다."));
          if (failed) { await ask('reset'); await booted(signal,onProgress,boots); }
          await ask('resume');
          try { await answered(app.pspSlot('load',slot)); }
          catch (e) { throw Object.assign(new Error(T("이어하기 실패 · 기존 저장은 유지됩니다. 처음부터 시작하거나 취소하세요.")),{code:'RESTORE',cause:e}); }
        }
        if (signal?.aborted) throw aborted();
        failed = false;
        keep(!!slots().auto && (protectAuto || restart || slot !== 'auto') && !replaceAuto);
        if (protect) notice = T("기존 이어하기를 보호 중입니다. 진행 상황은 수동으로 저장해 주세요.");
        host.style.setProperty('--frame-ratio',String(272/480));
        opening = false;
        if (rev === revision && !closing && !document.hidden) {
          await ask('resume');
          if (rev === revision && !closing && !document.hidden) play();
          else await ask('pause');
        } else await ask('pause');
        notify();
        create.place?.();
        return {system:'psp',id:game.id,name:game.name,canSave:true,notice};
      } catch (e) {
        opening = false;
        if (game) ask('pause').catch(() => {});
        notify();
        throw e;
      }
    }
    // The game stops at once; its continue save is written behind it.
    async function pause() {
      revision++;
      app.pspAudio?.(false);
      if (!game || closing || failed) return null;
      const was = running;
      running = false;
      rest();
      notify();
      await ask('pause');
      if (was && !protect) keepNow().catch(() => onWarning(T("이어하기를 저장하지 못했습니다. 저장 공간을 확인하세요.")));
      return null;
    }
    // Writes the continue save; kept is the promise of the last one, null when there is none to wait for.
    function keepNow() { return kept = answered(app.pspSlot('save','auto')); }
    // Before leaving: the game stands still and is saved, or this throws.
    async function settle() {
      if (!game || closing || failed) return;
      // PPSSPP that no longer answers must not keep the player here: six seconds for all of it.
      const all = pause().then(() => protect ? null : kept ?? keepNow());
      all.catch(() => {});
      try { await Promise.race([all,wait(6000).then(() => { throw new Error(); })]); }
      catch {
        kept = null;
        throw new Error(T("이어하기를 저장하지 못했습니다. 저장 공간을 확인하세요."));
      }
    }
    function resume() {
      if (!game || failed || opening || closing || running || document.hidden) return;
      const rev = ++revision;
      ask('resume').then(() => { if (rev === revision && !closing && !opening) { play(); notify(); } }).catch(report);
    }
    async function save(slot) {
      slot = String(slot);
      if (!game || opening || closing || failed || slot === 'auto') throw new Error(T("수동 저장 칸과 실행 상태를 확인하세요."));
      try { await answered(app.pspSlot('save',slot)); }
      catch { throw new Error(T("저장하지 못했습니다. 저장 공간을 확인하세요.")); }
      return {slot,persistent:true};
    }
    // Marks: moments to go back to, three files of PPSSPP's own and one for undoing the last return.
    const MARKS = ['mark1','mark2','mark3'];
    const live = () => { if (!game || opening || closing || failed) throw new Error(T("실행 중인 게임이 없습니다.")); };
    const marks = () => { const s = slots(); return MARKS.filter(n => s[n]).sort((a,b) => s[a]-s[b]).map(slot => ({slot})); };
    async function mark(spare) {
      live();
      const s = slots(), slot = spare ? 'markundo' : [...MARKS].sort((a,b) => (s[a] || 0)-(s[b] || 0))[0];
      await answered(app.pspSlot('save',slot));
      return {slot};
    }
    async function recall({slot}) {
      live();
      await answered(app.pspSlot('load',slot));
    }
    function close() {
      revision++;
      if (here) app.pspAudio?.(false);
      closing ??= (async () => {
        running = false;
        rest();
        notify();
        // Saved by settle() before. Leaving always works, also when PPSSPP no longer answers.
        if (game && !failed) await Promise.race([wait(6000),ask('pause').catch(() => {})]);
      })();
      return closing;
    }
    // One choice, no emulator terms (owner 2026-12-19: easy first; experts have PPSSPP itself).
    const LOOKS = {fast:[1,1],normal:[2,0],sharp:[3,0]};
    const look = () => { const s = read(); return s.skip || s.quality === 1 ? 'fast' : s.quality >= 3 ? 'sharp' : 'normal'; };
    const setLook = async v => { const [quality,skip] = LOOKS[v]; await ask('quality',quality); await ask('skip',skip); };
    return Object.freeze({start,pause,settle,resume,save,mark,recall,marks,close,state,cancel() {},
      row:() => ({slots:Object.fromEntries(Object.entries(slots()).map(([k,at]) => [k,{savedAt:at}]))}),
      options:() => [{label:T("화질"),value:look(),set:v => setLook(v).catch(report),
        choices:[['fast',T("빠르게 (느린 폰)")],['normal',T("보통 (추천)")],['sharp',T("선명하게 (빠른 폰)")]]}],
      effect:v => { if (game) ask('effect',v).catch(report); },
      mute:v => {
        muted = !!v;
        if (here) {
          if (muted) app.pspAudio?.(false);
          ask('mute',muted ? 1 : 0).then(()=>{ if (!muted && running && !closing) app.pspAudio?.(true); }).catch(report);
        }
      },
      // Kept by the app through a restart of the game.
      speed:v => { if (here) ask('speed',v > 1 ? 2 : 1).catch(report); },
      unlockAudio:() => true});
  }
  globalThis.RetroPspNative = Object.freeze({here,create});
})();
