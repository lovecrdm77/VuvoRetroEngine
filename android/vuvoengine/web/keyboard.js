// VuvoRetro Engine (GPL-3.0-or-later): the on-screen keyboard of the home computers.
// One button goes round: pad -> pad and the keys this game uses -> the whole keyboard (owner 2026-12-19).
// Which keys a game uses is learned from what the player pressed on the whole keyboard.
// Keys are numbered as the core numbers them (MSX: EC_* of blueMSX's InputEvent.h; DOS: dosKeys of jni.cpp).
// A DOS game also has the mouse: a finger on the picture moves it, a tap presses its button.
(() => {
  'use strict';
  const MODES = ['pad','few','full'];
  // [key, label, label with SHIFT, width, colour]
  const msx = japanese => {
    const L = {};
    [...'QWERTYUIOP'].forEach((c,i) => L[c] = 27+i);
    [...'ASDFGHJKL'].forEach((c,i) => L[c] = 41+i);
    [...'ZXCVBNM'].forEach((c,i) => L[c] = 54+i);
    const row = text => [...text].map(c => [L[c],c]);
    const shifted = japanese ? '!"#$%&\'()' : '!@#$%^&*()';
    const digits = [...'1234567890'].map((c,i) => [12+i,c,shifted[i] || '']);
    const sign = japanese ? {22:'-=',23:'^~',24:'¥|',37:'@`',38:'[{',50:';+',51:':*',52:']}',61:',<',62:'.>',63:'/?',64:'_'} :
      {22:'-_',23:'=+',24:'\\|',37:'[{',38:']}',50:';:',51:'\'"',52:'`~',61:',<',62:'.>',63:'/?',64:'´'};
    const s = n => [n,sign[n][0],sign[n][1] || ''];
    return [
      [[11,'ESC','',1,'red'],[1,'F1','',1,'grey'],[2,'F2','',1,'grey'],[3,'F3','',1,'grey'],[4,'F4','',1,'grey'],[5,'F5','',1,'grey'],
        [6,'STOP','',1,'red'],[8,'SEL','',1,'grey'],[7,'HOME','',1,'grey'],[9,'INS','',1,'grey'],[10,'DEL','',1,'grey'],[25,'BS','',1,'grey']],
      [...digits,s(22),s(23),s(24)],
      [[26,'TAB','',1,'grey'],...row('QWERTYUIOP'),s(37),s(38)],
      [[40,'CTRL','',1,'grey'],...row('ASDFGHJKL'),s(50),s(51),s(52)],
      [[53,'SHIFT','',1,'grey'],...row('ZXCVBNM'),s(61),s(62),s(63),[74,'↑','',1,'grey'],s(64)],
      [[66,'CAPS','',1.15,'grey'],[67,'GRAPH','',1.25,'grey'],[71,japanese ? 'かな' : 'CODE','',1.1,'grey'],[69,'SPACE','',4,''],[39,'RETURN','',2.5,'blue'],
        [73,'←','',1,'grey'],[75,'↓','',1,'grey'],[76,'→','',1,'grey']],
    ];
  };
  // Apple IIe. The two apple keys are the buttons of the joystick.
  const apple = () => {
    const row = (text,first,upper = '') => [...text].map((c,i) => [first+i,c,upper[i] || '']);
    return [
      [[11,'ESC','',1,'red'],...row('1234567890',12,'!@#$%^&*()'),[22,'-','_'],[23,'=','+'],[10,'DEL','',1.2,'grey']],
      [[26,'TAB','',1.2,'grey'],...row('QWERTYUIOP',27),[37,'[','{'],[38,']','}'],[24,'\\','|']],
      [[40,'CTRL','',1.4,'grey'],...row('ASDFGHJKL',41),[50,';',':'],[51,"'",'"'],[39,'RETURN','',1.8,'blue']],
      [[53,'SHIFT','',1.6,'grey'],...row('ZXCVBNM',54),[61,',','<'],[62,'.','>'],[63,'/','?'],[74,'↑','',1,'grey']],
      [[52,'`','~'],[67,'OPEN','',1.3,'grey'],[69,'SPACE','',5,''],[71,'SOLID','',1.3,'grey'],[73,'←','',1,'grey'],[75,'↓','',1,'grey'],[76,'→','',1,'grey']],
    ];
  };
  // PC. The keys of the number block are left to the row of digits.
  const pc = () => {
    const row = (text,upper = '') => [...text].map((c,i) => [c >= 'A' ? 10+c.charCodeAt(0)-65 : +c,c,upper[i] || '']);
    return [
      [[48,'ESC','',1.2,'red'],...Array.from({length:12},(_,i) => [36+i,'F'+(i+1),'',1,'grey'])],
      [[73,'`','~'],...row('1234567890','!@#$%^&*()'),[66,'-','_'],[67,'=','+'],[50,'BS','',1.3,'grey']],
      [[49,'TAB','',1.2,'grey'],...row('QWERTYUIOP'),[68,'[','{'],[69,']','}'],[70,'\\','|']],
      [[77,'CAPS','',1.4,'grey'],...row('ASDFGHJKL'),[71,';',':'],[72,"'",'"'],[51,'ENTER','',1.8,'blue']],
      [[53,'SHIFT','',1.5,'grey'],...row('ZXCVBNM'),[74,',','<'],[75,'.','>'],[76,'/','?'],[56,'↑','',1,'grey'],[61,'DEL','',1,'grey']],
      [[54,'CTRL','',1.2,'grey'],[55,'ALT','',1.2,'grey'],[52,'SPACE','',2.6,''],[60,'INS','',1,'grey'],[62,'HOME','',1,'grey'],[63,'END','',1,'grey'],
        [64,'PGUP','',1,'grey'],[65,'PGDN','',1,'grey'],[58,'←','',1,'grey'],[57,'↓','',1,'grey'],[59,'→','',1,'grey']],
    ];
  };
  const pcMods = new Set([53,54,55]), homeMods = new Set([53,40,67,71]);
  const pcPad = new Set([1,2,3,4,48,51,52,53,54,55,56,57,58,59]), homePad = new Set([69,39,11,1,5,53,67,73,74,75,76]);  // the pad presses these already
  // Shown until the game's own are known. Many Apple games move with I J K M.
  const FIRST = {msx:[12,13,14,15,16,32,59,2,3,8],apple2:[12,13,14,15,32,59,34,47,48,60],dos:[34,23,36,37,38,40,45,49,22,18]}, FEW = 10;
  // A short tap must last long enough to be seen by a game that looks at the keys now and then.
  const HOLD = 4, GAP = 3;
  const dos = () => game?.system === 'dos', MODIFIERS = {has:n => (dos() ? pcMods : homeMods).has(n)}, ON_PAD = {has:n => (dos() ? pcPad : homePad).has(n)};
  let box, root, active, haptic, changed, game = null, mode = 'pad', rows = [], used = {};
  // order: the taps that wait for their turn, each with the SHIFT or CTRL that was down for it.
  const faces = new Map(), keys = new Map(), mods = new Map(), fingers = new Map(), order = [];
  let last = '', free = GAP;  // what the last key was pressed with, pictures since no key is down

  function paint(n) { faces.get(n)?.classList.toggle('held',mods.has(n) || !!keys.get(n)?.fingers); }
  function clear() {
    touches.clear(); tap = 0;
    fingers.clear(); keys.clear(); mods.clear(); order.length = 0;
    last = ''; free = GAP;
    for (const n of faces.keys()) paint(n);
  }
  function build() {
    box.replaceChildren();
    faces.clear();
    box.className = mode;
    box.hidden = mode === 'pad' || !game;
    root.classList.toggle('keysFull',!!game && mode === 'full');
    root.classList.toggle('keysFew',!!game && mode === 'few');
    if (box.hidden) return;
    let show = rows;
    if (mode === 'few') {
      const all = rows.flat(), pick = Object.entries(used).sort((a,b) => b[1]-a[1]).map(([n]) => +n).filter(n => !ON_PAD.has(n) && !MODIFIERS.has(n));
      const want = new Set([...pick,...FIRST[game.system]].slice(0,FEW+pick.length));
      const chosen = new Set([...want].slice(0,FEW));
      show = [all.filter(k => chosen.has(k[0])).map(k => [k[0],k[1],k[2],1,k[4]])];
    }
    // Size one unit from the widest row. Extra space goes to the wide controls,
    // never to the letters of a shorter row.
    const units = list => list.reduce((sum,k) => sum+(k[3] ?? 1),0);
    const cols = Math.max(...show.map(units));
    const caps = document.createElement('div');
    caps.className = 'caps';
    caps.style.cssText = '--cols:'+cols+';--rows:'+show.length;
    box.append(caps);
    for (const list of show) {
      const line = document.createElement('div');
      const wide = list.filter(k => k[3] > 1).length;
      const extra = wide ? (cols-units(list))/wide : 0;
      line.style.gridTemplateColumns = list.map(k =>
        'minmax(0,'+((k[3] ?? 1)+(k[3]>1 ? extra : 0))+'fr)').join(' ');
      for (const [n,label,upper,width = 1,colour] of list) {
        const b = document.createElement('button');
        b.type = 'button';
        b.tabIndex = -1;
        b.dataset.code = n;
        b.className = colour || 'light';
        if (label.length > 1) b.classList.add('word');
        if (label.length > 3 && width <= 1 && mode === 'full') b.classList.add('long');
        if (upper) b.classList.add('pair');
        b.setAttribute('aria-label',label);
        if (upper) { const u = document.createElement('small'); u.textContent = upper; b.append(u); }
        b.append(label);
        line.append(b);
        faces.set(n,b);
      }
      caps.append(line);
    }
  }
  function keep() {
    try { localStorage.setItem(game.id,JSON.stringify({mode,used})); } catch {}
  }
  // The key nearest to the finger: the thin gaps between keys belong to one of them.
  function keyAt(x,y) {
    let best = null, near = Infinity;
    for (const [n,b] of faces) {
      const r = b.getBoundingClientRect();
      const d = Math.hypot(Math.max(r.left-x,0,x-r.right),Math.max(r.top-y,0,y-r.bottom));
      if (d < near) { near = d; best = n; if (!d) break; }
    }
    return best;
  }
  function down(e) {
    if (e.button !== 0 || e.target === box) return;
    e.preventDefault();
    root.focus({preventScroll:true});
    if (!active()) return;
    const n = keyAt(e.clientX,e.clientY);
    if (n === null) return;
    box.setPointerCapture(e.pointerId);
    haptic();
    if (MODIFIERS.has(n)) {
      // Pressed once it stays down for the next key; pressed again it is let go.
      if (mods.has(n)) mods.delete(n);
      else { mods.set(n,{finger:true,used:false}); fingers.set(e.pointerId,n); }
      return paint(n);
    }
    const held = [...mods.keys()].sort().join();
    for (const [id,m] of mods) {
      m.used = true;
      if (!m.finger) { mods.delete(id); paint(id); }  // for this one key only
    }
    fingers.set(e.pointerId,n);
    const k = keys.get(n) ?? {fingers:0,on:false,t:GAP,held:''};
    k.fingers++;
    keys.set(n,k);
    order.push({n,held});
    if (mode === 'full') { used[n] = (used[n] || 0)+1; keep(); }
    paint(n);
  }
  function up(e) {
    const n = fingers.get(e.pointerId);
    if (n === undefined) return;
    fingers.delete(e.pointerId);
    const m = mods.get(n), k = keys.get(n);
    if (m) { m.finger = false; if (m.used) mods.delete(n); }
    if (k) k.fingers--;
    paint(n);
  }
  // The picture of a DOS game as a touchpad: how many fingers are on it and where the first one is.
  const touches = new Map();
  let tap = 0, most = 0, spot = [0,0];
  function place(e) {
    const r = e.currentTarget.getBoundingClientRect(), at = (v,from,n) => Math.round(Math.max(-1,Math.min(1,(v-from)/n*2-1))*32767);
    return [at(e.clientX,r.left,r.width),at(e.clientY,r.top,r.height)];
  }
  function padDown(e) {
    if (!dos() || e.button !== 0 || !active()) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    if (!touches.size) { spot = place(e); most = 0; }
    touches.set(e.pointerId,true);
    most = Math.max(most,touches.size);
    tap = 3;  // seen by at least this many pictures, however short it was
  }
  function padMove(e) {
    if (touches.size && e.pointerId === touches.keys().next().value) spot = place(e);
  }
  function padUp(e) { touches.delete(e.pointerId); }
  function touch() {
    const n = touches.size || (tap > 0 ? most : 0);
    if (tap) tap--;
    if (!n) return null;
    const b = new Uint8Array(5), v = new DataView(b.buffer);
    b[0] = Math.min(n,4);
    v.setInt16(1,spot[0],true);
    v.setInt16(3,spot[1],true);
    return b;
  }
  // Once for every picture of the game: the keys that are down, a bit each, and the fingers; or null.
  function sample() {
    const at = dos() ? touch() : null, down = pressed();
    return at ? {keys:down?.keys ?? null,touch:at} : down;
  }
  function pressed() {
    if (!game || !keys.size && !mods.size) return null;
    const bytes = new Uint8Array(13), press = n => { bytes[n >> 3] |= 1 << (n & 7); };
    const waits = n => order.some(o => o.n === n);
    let down = false;
    for (const [n,k] of keys) {
      k.t++;
      // Let go when the finger has, when the same key comes again, or when the next wants another SHIFT.
      if (k.on && k.t > HOLD && (!k.fingers || waits(n) || order.length && order[0].held !== k.held)) { k.on = false; k.t = 0; }
      down ||= k.on;
    }
    free = down ? 0 : free+1;
    while (order.length) {
      const o = order[0], k = keys.get(o.n);
      if (k.on || k.t < GAP || o.held !== last && free < GAP) break;
      order.shift();
      k.on = true; k.t = 1; k.held = last = o.held; free = 0;
    }
    for (const n of mods.keys()) press(n);
    for (const [n,k] of keys) {
      if (k.on) { press(n); if (k.held) k.held.split(',').forEach(m => press(+m)); }
      else if (!k.fingers && k.t >= GAP && !waits(n)) { keys.delete(n); paint(n); }
    }
    return {keys:bytes};
  }
  function setMode(next) {
    mode = MODES.includes(next) ? next : 'pad';
    clear();
    build();
    changed(mode);
  }
  globalThis.RetroKeyboard = Object.freeze({
    // The page: where the keyboard goes, whether the game runs, a tick under the finger, the mode shown.
    attach(o) {
      ({box,root,active,haptic,changed} = o);
      box.addEventListener('pointerdown',down);
      for (const t of ['pointerup','pointercancel','lostpointercapture']) box.addEventListener(t,up);
      for (const t of ['contextmenu','selectstart']) box.addEventListener(t,e => e.preventDefault());
      o.screen.addEventListener('pointerdown',padDown);
      o.screen.addEventListener('pointermove',padMove);
      for (const t of ['pointerup','pointercancel','lostpointercapture']) o.screen.addEventListener(t,padUp);
    },
    // {id, system, japanese}: a game with a keyboard is on the screen; null = none.
    game(next) {
      if (next?.id === game?.id) return;
      game = next;
      let kept = null;
      try { kept = JSON.parse(localStorage.getItem(game?.id) || 'null'); } catch {}
      used = kept?.used && typeof kept.used === 'object' ? kept.used : {};
      rows = !game ? [] : game.system === 'apple2' ? apple() : game.system === 'dos' ? pc() : msx(game.japanese);
      setMode(game ? kept?.mode : 'pad');
    },
    next() { setMode(MODES[(MODES.indexOf(mode)+1) % MODES.length]); keep(); return mode; },
    clear,sample,mode:() => mode,
  });
})();
