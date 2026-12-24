(() => {
  'use strict';
  // root is the play area only (focusable, tabindex="-1"). One [data-dpad]
  // square and [data-key="A"] etc. inside it. Set touch-action:none on
  // those controls only. UI dialogs outside root should call player.pause().
  const K = RetroEngines.keys;
  const arrows = {ArrowUp:K.Up,ArrowDown:K.Down,ArrowLeft:K.Left,ArrowRight:K.Right};
  const shortcuts = {A:'Z',B:'X',X:'C',Y:'V',L:'A',R:'S',L2:'Q',R2:'W',Start:'Enter',Select:'Shift'};
  // Touch controls the player chose (2026-12-18): size, see-through, height, distance from the
  // edge, vibration and turbo buttons. Kept on this device only.
  const TOUCH_KEY = 'vuvoretro-touch-v1', TOUCH_MOST = 0.7;
  function touchPrefs() {
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(TOUCH_KEY) || '{}') || {}; } catch {}
    const num = (v,lo,hi,d) => v !== undefined && v !== null && Number.isFinite(+v) ? Math.min(hi,Math.max(lo,+v)) : d;
    // size: of the largest (TOUCH_MOST). What was saved before 1.1.0 as "size" went from 0.7 to 1.4 of a
    // larger stick; every one of those is the largest now (owner 2026-12-20: the old 70 % is the new 100 %).
    return {fit:num(saved.fit,0.6,1,1),opacity:num(saved.opacity===0.72 ? 1 : saved.opacity,0.2,1,1),
      lift:num(saved.lift,-60,160,0),inset:num(saved.inset,0,120,0),
      vibrate:['off','light','strong'].includes(saved.vibrate) ? saved.vibrate : 'light',
      // Auto fire (2026-12-18): switched on and off from the top bar; the chosen buttons (A and B
      // until the player picks others) repeat by themselves while held.
      auto:saved.auto === true,
      turbo:Array.isArray(saved.turbo) ? saved.turbo.filter(k => ['A','B','X','Y','L','R','L2','R2'].includes(k)) : ['A','B']};
  }
  function setTouch(patch) {
    const next = patch === null ? {} : {...touchPrefs(),...patch};
    try { localStorage.setItem(TOUCH_KEY,JSON.stringify(next)); } catch {}
    dispatchEvent(new Event('vuvoretro-touch'));
    return touchPrefs();
  }
  function applyTouch(root,p) {
    const s = root.style;
    if (!s) return;
    s.setProperty('--touch-scale',String(Math.round(p.fit*TOUCH_MOST*1000)/1000));
    s.setProperty('--touch-opacity',String(p.opacity));
    s.setProperty('--touch-lift',p.lift+'px');
    s.setProperty('--touch-inset',p.inset+'px');
  }
  function layout(system) {
    const {input} = RetroEngines.inspect(system).features;
    const labels = {Move:T("이동"),Pause:T("일시정지"),Start:'Start',Select:'Select',A:'A',B:'B',X:'X',Y:'Y',L:'L',R:'R'};
    if (system === 'sms' || system === 'gg') {
      labels.A = '1';
      labels.B = '2';
      if (system === 'sms') labels.Start = 'PAUSE';
    }
    if (system === 'md') { labels.R = 'C'; labels.L = 'Z'; }
    if (system === 'psx') Object.assign(labels,{A:'○',B:'×',X:'△',Y:'□',L:'L1',R:'R1',L2:'L2',R2:'R2'});
    // MSX: the joystick's two buttons, and the keys games ask for most.
    if (system === 'msx') Object.assign(labels,{A:'1',B:'2',X:'Esc',Y:'⏎',L:'Shift',R:'Graph',Start:'F1',Select:'F5'});
    // Apple II: the joystick's two buttons; a game that does not look at it gets space and RETURN.
    if (system === 'apple2') Object.assign(labels,{A:'1',B:'2',X:'Esc',Y:'⏎',Start:'⏎',Select:'Esc'});
    // DOS: the keys games used in place of a joystick.
    if (system === 'dos') Object.assign(labels,{A:'Alt',B:'Ctrl',X:'Space',Y:'Shift',L2:'1',L:'2',R:'3',R2:'4',Start:'⏎',Select:'Esc'});
    if (system === 'pce') { labels.A = 'I'; labels.B = 'II'; labels.Start = 'Run'; }
    const bindings = {Move:T("방향키")};
    const keyboard = new Map(Object.entries(arrows));
    const codes = system === 'md' ? {A:'Z',B:'X',R:'C',X:'A',Y:'S',L:'D',Start:'Enter'} : shortcuts;
    for (const [key,code] of Object.entries(codes)) {
      if (!input.includes(key)) continue;
      bindings[key] = code;
      if (code === 'Shift') {
        keyboard.set('ShiftLeft',K.Select);
        keyboard.set('ShiftRight',K.Select);
      } else keyboard.set(code.length === 1 ? 'Key'+code : code,K[key]);
    }
    bindings.Pause = 'Space / Esc';
    // Standard button indices are south, east, west, north. Keep the
    // original two-button mapping and match the physical SNES diamond.
    // An arcade panel counts its buttons 1-4 as south, east, west, north (A B X Y here).
    const buttons = system === 'arcade' ? [K.A,K.B,K.X,K.Y] : input.includes('X') ? [K.B,K.A,K.Y,K.X] : [K.A,K.B,0,0];
    // Mega Drive: A, B and C are west, south and east; X and Y (north) and Z take the rest.
    if (system === 'md') buttons.splice(0,4,K.B,K.R,K.A,K.Y);
    buttons.push(...(system === 'md' ? [K.X,K.L] : [K.L,K.R]),...(input.includes('L2') ? [K.L2,K.R2] : [0,0]),K.Select,K.Start,0,0,K.Up,K.Down,K.Left,K.Right);
    const mask = input.reduce((m,k) => m | K[k],0);
    return {bindings,labels,keyboard,buttons,mask};
  }
  function attach(root,active,pause) {
    let system, controls;
    function current() {
      const next = root.dataset.system || 'gba';
      if (system !== next) {
        clear();
        system = next;
        controls = layout(next);
      }
      return controls;
    }
    const keys = new Set(), touches = new Map();
    const controller = new AbortController();
    const listen = (node,event,fn) => node.addEventListener(event,fn,{signal:controller.signal});
    let waitNeutral = false, padIndex = null, taps = 0, lifted = null;
    function clear() {
      note('clear');
      taps = 0;
      keys.clear();
      for (const [id,{target}] of touches) {
        if (target.hasAttribute('data-dpad')) knob(target,0,0);
        target.classList?.remove('held');
        for (const b of target.querySelectorAll?.('.held') ?? []) b.classList.remove('held');
        if (target.hasPointerCapture(id)) target.releasePointerCapture(id);
      }
      touches.clear();
      waitNeutral = true;
      padIndex = null;
    }
    function allowed() {
      return active() && !document.hidden && !root.hidden &&
        !root.closest('[hidden],[inert]') &&
        !document.querySelector('dialog[open],[role="dialog"][aria-modal="true"]:not([hidden])');
    }
    const editable = el => el?.isContentEditable ||
      el?.closest('input,textarea,select,[role="textbox"],[contenteditable="true"]');
    listen(root,'keydown',e => {
      if(globalThis.VuvoPads?.keyboard&&e.code!=='Escape')return;
      if (!allowed() || e.defaultPrevented || e.isComposing || editable(e.target) ||
          e.target.closest('button,a,[role="button"]')) return;
      if (e.metaKey || e.ctrlKey || e.altKey || e.code === 'Tab') {
        keys.clear();
        return;
      }
      // Only a physical Shift pressed here owns Select. A modifier inherited
      // from another control must not turn shortcuts into game input.
      const {keyboard} = current();
      const shift = e.code === 'ShiftLeft' || e.code === 'ShiftRight';
      const selectHeld = keys.has('ShiftLeft') || keys.has('ShiftRight');
      if (e.shiftKey && !shift && (!selectHeld || !keyboard.has(e.code))) return;
      if (e.code === 'Space' || e.code === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (!e.repeat) pause();
      } else if (keyboard.has(e.code)) {
        if (e.repeat && !keys.has(e.code)) return;
        keys.add(e.code);
        e.stopPropagation();
        if (!shift) e.preventDefault();
      }
    });
    listen(window,'keyup',e => keys.delete(e.code));
    listen(root,'focusout',e => {
      if (e.relatedTarget === root) return;
      note('focusout');
      taps = 0;
      keys.clear();
    });
    // Touch feel (2026-12-18), as good touch-screen game apps do:
    //  - a short tick under the finger on every new press and every new pad direction (setting);
    //  - the face buttons answer to where the finger is, not to the element it first touched: a
    //    touch a little outside a button still counts, sliding to another button presses it, and
    //    the spot between two buttons presses both;
    //  - shoulder and Start/Select buttons only let go a little outside their edge;
    //  - chosen buttons repeat by themselves while held (turbo, 15 presses a second).
    let prefs = touchPrefs(), turboMask = 0;
    function readPrefs() {
      prefs = touchPrefs();
      turboMask = prefs.auto ? prefs.turbo.reduce((m,k) => m | (K[k] ?? 0),0) : 0;
      applyTouch(root,prefs);
    }
    readPrefs();
    listen(window,'vuvoretro-touch',readPrefs);
    // Level for the app: 0 pad, 1 button; +2 when the player chose strong.
    function buzz(button) {
      if (prefs.vibrate === 'off') return;
      const app = globalThis.VuvoRetroEngine, level = (button ? 1 : 0) + (prefs.vibrate === 'strong' ? 2 : 0);
      try {
        if (app?.haptic) app.haptic(level);
        else navigator.vibrate?.([20,35,30,50][level]);
      } catch {}
    }
    function pressed(item,mask) {
      const added = mask & ~item.mask;
      item.mask = mask;
      // Buttons reached since the game last read the controls: a slide that ends on a button and
      // lifts at once must still press it for one frame (2026-12-18: B to A lost the A).
      item.fresh = (item.fresh ?? 0) | added;
      if (added) buzz(true);
    }
    // Which face buttons a finger at (x,y) holds.
    function faceMask(zone,x,y,sliding) {
      const controls = current(), spots = [];
      for (const b of zone.querySelectorAll('[data-key]')) {
        if (b.hidden || b.disabled) continue;
        const bit = (K[b.dataset.key] ?? 0) & controls.mask;
        const r = b.getBoundingClientRect();
        if (!bit || !r.width || !r.height) continue;
        const cx = r.left+r.width/2, cy = r.top+r.height/2, radius = Math.min(r.width,r.height)/2;
        spots.push({bit,cx,cy,radius,d:Math.hypot(x-cx,y-cy)});
      }
      spots.sort((a,b) => a.d/a.radius - b.d/b.radius);
      const [one,two] = spots;
      if (!one) return 0;
      // Sliding across (2026-12-18): a thumb reaches its next button "late" (its contact point
      // trails), so the nearer button takes over at once, with a thin both-buttons strip in between.
      if (sliding) {
        if (two && one.d <= one.radius*1.6 && two.d <= two.radius*1.6 &&
            Math.abs(one.d-two.d) <= Math.hypot(one.cx-two.cx,one.cy-two.cy)*0.1) return one.bit | two.bit;
        return one.d <= one.radius*1.6 ? one.bit : 0;
      }
      if (one.d <= one.radius) return one.bit;
      // Between two neighbours: both, in the narrow middle strip where neither is clearly nearer.
      if (two) {
        const apart = Math.hypot(one.cx-two.cx,one.cy-two.cy);
        if (one.d <= apart*0.58 && two.d <= apart*0.58 &&
            one.d <= one.radius*1.6 && two.d <= two.radius*1.6) return one.bit | two.bit;
      }
      // A little outside a button still counts.
      return one.d <= one.radius*1.3 ? one.bit : 0;
    }
    function showHeld(zone,mask) {
      for (const b of zone.querySelectorAll('[data-key]'))
        b.classList.toggle('held',!!(mask & (K[b.dataset.key] ?? 0)));
    }
    // The face-button area for a touch that missed every control: within reach of a face button.
    function nearFace(x,y) {
      for (const zone of root.querySelectorAll('.actions')) {
        if (zone.closest('[hidden]') || !root.contains(zone)) continue;
        if (faceMask(zone,x,y)) return zone;
      }
      return null;
    }
    function release(e) {
      const item = touches.get(e.pointerId);
      if (!item) return;
      if (item.target.hasAttribute('data-dpad') || item.face) {
        note(e.type+' '+Math.round(e.clientX)+','+Math.round(e.clientY)+' mask '+item.mask);
        if (e.type !== 'pointerup' && e.type !== 'pointercancel') return;
      }
      // On mobile both events can precede the next emulated frame. Only a
      // completed button tap, never an aborted gesture or a sampled hold,
      // needs to survive until that frame. D-pad movement stays continuous.
      if (e.type === 'pointerup' && !item.sampled && item.mask &&
          !item.target.hasAttribute('data-dpad') && allowed() && document.activeElement === root &&
          !item.target.closest('[hidden],:disabled')) {
        if (item.face || inside(item.target.getBoundingClientRect(),e,24)) taps |= item.mask;
      }
      if (e.type === 'pointerup' && item.face && item.fresh && allowed()) taps |= item.fresh & item.mask;
      touches.delete(e.pointerId);
      if (item.target.hasAttribute('data-dpad') && (e.type === 'pointerup' || e.type === 'pointercancel'))
        lifted = {at:performance.now(),x:e.clientX,y:e.clientY,item};
      if (item.target.hasAttribute('data-dpad')) knob(item.target,0,0);
      if (item.face) showHeld(item.target,heldFace(item.target));
      else item.target.classList?.remove('held');
      if (item.target.hasPointerCapture(e.pointerId)) item.target.releasePointerCapture(e.pointerId);
    }
    // Face buttons still held by other fingers on the same area.
    function heldFace(zone) {
      let mask = 0;
      for (const t of touches.values()) if (t.target === zone) mask |= t.mask;
      return mask;
    }
    const inside = (r,e,margin) => e.clientX >= r.left-margin && e.clientX < r.right+margin &&
      e.clientY >= r.top-margin && e.clientY < r.bottom+margin;
    // Touch pad (2026-12-18, owner: back to simple buttons): four pentagon direction buttons meeting
    // in the pad centre; the button under the finger is pressed, the corners between two press both.
    // There is no neutral spot while touching (lifting is neutral); the finger
    // may slide off the pad and still steer by where it is until it lifts.
    // Touch notes for checking the pad on a test device: kept only when a tester has created
    // globalThis.VuvoRetroPadLog (an array) first; normal play records nothing.
    const note = text => { const padLog = globalThis.VuvoRetroPadLog; if (!Array.isArray(padLog)) return;
      padLog.push(Math.round(performance.now())+' '+text); if (padLog.length > 60) padLog.shift(); };
    // VuvoRetroPadLog: event names and numbers only, shared by every deck, for diagnosing drops
    const DIRS = [['up',K.Up],['down',K.Down],['left',K.Left],['right',K.Right]];
    function knob(pad,mask) {
      for (const [name,bit] of DIRS) pad.querySelector?.('.dir.'+name)?.classList.toggle('on',!!(mask & bit));
    }
    function steer(item,e,r) {
      const dx = e.clientX-(r.left+r.width/2), dy = e.clientY-(r.top+r.height/2), dist = Math.hypot(dx,dy);
      const before = item.mask;
      // No neutral middle (owner: lifting the finger is neutral): any spot gives a direction, so a
      // slide across the centre reverses at once.
      if (dist >= 2) item.mask = axes(dx/dist,dy/dist,0.42);
      else if (!item.steered) item.mask = 0;
      if (item.mask) item.steered = true;
      if (item.mask !== before) buzz(false);
      knob(item.target,item.mask);
    }
    function move(e) {
      const item = touches.get(e.pointerId);
      if (!item) return;
      const r = item.target.getBoundingClientRect();
      if (!allowed() || !r.width || !r.height) return release(e);
      if (item.target.hasAttribute('data-dpad')) return steer(item,e,r);
      if (item.face) {
        // A finger resting in place keeps its first reading (a press between two buttons stays both).
        item.slid ||= Math.hypot(e.clientX-item.sx,e.clientY-item.sy) > 12;
        const was = item.mask;
        pressed(item,faceMask(item.target,e.clientX,e.clientY,item.slid));
        if (item.mask !== was) note('face '+item.mask+' '+Math.round(e.clientX)+','+Math.round(e.clientY)+(item.slid ? ' slid' : ''));
        showHeld(item.target,heldFace(item.target));
        return;
      }
      if (!inside(r,e,24)) return release(e);
    }
    listen(root,'pointerdown',e => {
      if (!allowed() || e.button !== 0 || e.ctrlKey || e.metaKey || e.altKey) return;
      // The top bar and its buttons are never game input (a tap there near A must stay a tap).
      if (e.target.closest?.('.deck,#stopped,#keyboard')) return;
      let target = e.target.closest('[data-key],[data-dpad],.actions');
      if (target?.parentElement?.classList.contains('actions')) target = target.parentElement;
      if (!target) target = nearFace(e.clientX,e.clientY);
      // The touch screen sometimes reports a fast-moving thumb as "lifted" and a new finger close
      // by in the same instant. Off the buttons and right after the pad lifted: still the pad.
      const back = lifted;
      lifted = null;
      // (2026-12-18) It may also land on the pad itself, which used to start over in neutral (grey).
      if (back && (!target || target === back.item.target) && performance.now() - back.at < 220 &&
          Math.hypot(e.clientX - back.x,e.clientY - back.y) < 160 && root.contains(back.item.target)) {
        e.preventDefault();
        const {target:pad,mask,steered} = back.item;
        pad.setPointerCapture(e.pointerId);
        touches.set(e.pointerId,{target:pad,mask,sampled:false,steered});
        note('rejoin '+Math.round(e.clientX)+','+Math.round(e.clientY)+' mask '+mask);
        return move(e);
      }
      if (!target || !root.contains(target) || target.closest('[hidden],:disabled')) return;
      const controls = current();
      const face = target.classList.contains('actions');
      const mask = !face && Object.hasOwn(K,target.dataset.key) ? K[target.dataset.key] : 0;
      if (!face && !(mask & controls.mask) && !target.hasAttribute('data-dpad')) return;
      e.preventDefault();
      root.focus({preventScroll:true});
      target.setPointerCapture(e.pointerId);
      const item = {target,mask:0,sampled:false,face,sx:e.clientX,sy:e.clientY,slid:false};
      touches.set(e.pointerId,item);
      if (face) {
        pressed(item,faceMask(target,e.clientX,e.clientY));
        note('faceDown '+item.mask+' '+Math.round(e.clientX)+','+Math.round(e.clientY)+' '+
          [...target.querySelectorAll('[data-key]:not([hidden])')].map(b => {
            const r = b.getBoundingClientRect();
            return b.dataset.key+'@'+Math.round(r.left+r.width/2)+','+Math.round(r.top+r.height/2)+'r'+Math.round(Math.min(r.width,r.height)/2);
          }).join(' '));
        showHeld(target,heldFace(target));
      } else if (!target.hasAttribute('data-dpad')) {
        pressed(item,mask);
        target.classList.add('held');
      } else move(e);
    });
    // A held button or pad must never become a long press: the browser would cancel every touch.
    for (const type of ['contextmenu','selectstart','dragstart']) listen(root,type,e => { if (allowed()) e.preventDefault(); });
    // Finger moves arrive as soon as the screen reports them (not once per drawn frame) where the
    // browser offers that: a held direction or a slide answers sooner.
    listen(root,'pointermove',move);
    if ('onpointerrawupdate' in globalThis) listen(root,'pointerrawupdate',move);
    for (const type of ['pointerup','pointercancel','lostpointercapture']) listen(root,type,release);
    listen(root,'pointerleave',release);
    listen(window,'pointerup',release);
    listen(window,'pointercancel',release);
    listen(window,'gamepaddisconnected',clear);
    function axes(x,y,t) {
      return (x < -t ? K.Left : x > t ? K.Right : 0) |
        (y < -t ? K.Up : y > t ? K.Down : 0);
    }
    function gamepad({buttons,mask:allowedMask}) {
      let pads;
      try { pads = navigator.getGamepads?.(); } catch { return 0; }
      const pad = Array.from(pads || []).find(p => p?.connected && p.mapping === 'standard');
      if (!pad) { padIndex = null; return 0; }
      if (padIndex !== null && pad.index !== padIndex) waitNeutral = true;
      padIndex = pad.index;
      let mask = axes(pad.axes[0],pad.axes[1],0.45);
      buttons.forEach((bit,i) => { if (pad.buttons[i]?.pressed) mask |= bit; });
      mask &= allowedMask;
      if (!mask) waitNeutral = false;
      return waitNeutral ? 0 : mask;
    }
    function sample() {
      if (!allowed()) { clear(); return 0; }
      const controls = current();
      const {keyboard} = controls;
      let mask = taps;
      taps = 0;
      // Keys and game pads need the play area's focus; a finger on the screen does not (2026-12-18:
      // focus moving for a moment used to drop a held pad until the finger was lifted).
      if(globalThis.VuvoPads)mask |= VuvoPads.mask() & controls.mask;
      if (document.activeElement === root) {
        if(!globalThis.VuvoPads)mask |= gamepad(controls);
        for (const code of keys) mask |= keyboard.get(code);
      } else if (keys.size) keys.clear();
      let held = 0;
      for (const item of touches.values()) {
        let m = item.mask;
        // Auto fire: chosen buttons held by a finger go on for 2 frames and off for 2 (15 times a
        // second), starting on at the moment of the press.
        if (m & turboMask) {
          item.beat = ((item.beat ?? -1) + 1) & 0xffff;
          if (item.beat & 2) m &= ~turboMask;
        }
        held |= m;
        item.sampled = true;
        item.fresh = 0;
      }
      return mask | held;
    }
    return {sample,clear,dispose() { clear(); controller.abort(); }};
  }
  globalThis.RetroInput = Object.freeze({attach,layout,touch:Object.freeze({get:touchPrefs,set:setTouch})});
})();
