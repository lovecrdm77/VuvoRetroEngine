// VuvoRetro Engine play page (GPL-3.0-or-later). The play area of the VuvoRetro web app, on its own:
// it opens the one game the VuvoRetro app handed over (vr/request.json, vr/file/N), runs it with the
// same players, buttons and save slots, and closes the screen when the player leaves.
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const deck = $('console'), sheet = $('sheet'), content = $('content'), notice = $('notice');
  const paths = {
    restart:'M12 2v10M7 5.5a9 9 0 1 0 10 0M21.5 5L17 5.5l.7 4.5',
    close:'M5 5l14 14M5 19L19 5',
    info:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 11v6M12 7v.5',
    play:'M6 3l14 9-14 9Z',pause:'M7 4h2v16H7ZM15 4h2v16h-2Z',back:'M11 5l-7 7 7 7M5 12h15',
    volume:'M3 9h4l5-5v16l-5-5H3ZM16 8q4 4 0 8M19 5q6 7 0 14',
    auto:'M13 2L5 13h6l-1 9 8-11h-6Z',
    fast:'M3 5l8 7-8 7ZM12 5l8 7-8 7Z',
    mute:'M3 9h4l5-5v16l-5-5H3ZM16 9l6 6M22 9l-6 6',
    keys:'M3 6h18v12H3zM7 10h.01M11 10h.01M15 10h.01M18 10h.01M7 14h10',
    menu:'M3 7h7m4 0h7M3 17h3m4 0h11M10 4h4v6h-4ZM6 14h4v6H6Z',
    save:'M4 3h13l4 4v14H4ZM8 3v6h8V3M8 21v-7h9v7',
    'ds-top':'M2 5h13v11H2ZM18 9h4v5h-4Z','ds-bottom':'M2 9h4v5H2ZM9 5h13v11H9Z','ds-both':'M2 7h9v9H2ZM13 7h9v9h-9Z'
  };
  const ARCADE_BUTTONS = ['A','B','X','Y','L','R'];
  // PSP face buttons by place in the diamond (B south, A east, Y west, X north).
  const PSP_LABELS = {A:'○',B:'×',X:'△',Y:'□'};
  const ARCADE_LABELS = {Select:T("동전"),Start:T("시작"),A:'1',B:'2',X:'3',Y:'4',L:'5',R:'6'};
  const native = globalThis.VuvoRetroEngine;  // Java bridge (PlayerActivity)
  function node(tag,text,cls) {
    const el = document.createElement(tag);
    if (text != null) el.textContent = text;
    if (cls) el.className = cls;
    return el;
  }
  function svg(tag,attrs) {
    const el = document.createElementNS('http://www.w3.org/2000/svg',tag);
    for (const [k,v] of Object.entries(attrs)) el.setAttribute(k,v);
    return el;
  }
  function icon(el,type,label) {
    el.querySelector('.icon')?.remove();
    if (label) { el.title = label; el.setAttribute('aria-label',label); }
    if (el.hasAttribute('aria-label')) el.title = el.getAttribute('aria-label');
    const art = svg('svg',{class:'icon',viewBox:'0 0 24 24',fill:'none',stroke:'currentColor',
      'stroke-width':1.8,'stroke-linecap':'round','stroke-linejoin':'round','aria-hidden':true});
    art.append(svg('path',{d:paths[type] || ''}));
    el.prepend(art);
  }
  function button(text,action,cls,type,label) {
    const el = node('button',text,cls);
    if (type) icon(el,type,label);
    else if (label) el.setAttribute('aria-label',label);
    el.addEventListener('click',action);
    return el;
  }
  for (const el of document.querySelectorAll('[data-icon]')) icon(el,el.dataset.icon);
  let timer;
  // Inspect only the startup of an MSX disk. Keep a number, never a picture.
  function diskHint() {
    const text = T("화면이 멈춰 있으면 A 버튼을 눌러 보세요.");
    let since = 0, previous, next = 0, shown = false, done = false;
    function stop() {
      if (shown && notice.textContent === text) notice.hidden = true;
      done = true;
    }
    function watch({width,height,rgba},input,now) {
      if (done) return;
      if (input) return stop();
      if (now < next) return;
      next = now + (shown ? 60 : 180);
      const colors = new Set();
      let lines = 0, sig = width * 31 + height;
      const pixels = new Uint32Array(rgba.buffer,rgba.byteOffset,width*height);
      for (let y=0;y<height;y+=2) {
        let edges=0, last;
        for (let x=0;x<width;x+=2) {
          const c = pixels[y*width+x];
          sig = Math.imul(sig ^ c,16777619);
          if (c === last) continue;
          if (x) edges++;
          last = c;
          colors.add(c);
          if (colors.size > 4) { previous = undefined; if (shown) stop(); return; }
        }
        if (edges >= 8) lines++;
      }
      // Text has a few colours and repeated foreground strokes across rows.
      if (lines < 4 || lines > height*.44 || sig !== previous) {
        if (shown) return stop();
        previous = lines < 4 || lines > height*.44 ? undefined : sig;
        since = now;
      } else if (!shown && now-since >= 5000 && notice.hidden && sheet.hidden) {
        clearTimeout(timer);
        notice.textContent = text;
        notice.hidden = false;
        shown = true;
        next = now + 60;
      }
    }
    return {watch,stop};
  }
  let hint;

  let hintTimer;
  function toast(message,duration=5500) {
    clearTimeout(timer);
    notice.textContent = message;
    notice.hidden = false;
    timer = setTimeout(() => { notice.hidden = true; },duration);
  }
  // A short message with one button in it, for taking back what was just done.
  function offer(message,name,action) {
    toast(message,name ? 4000 : 1500);
    if (!name) return;
    const b = button(name,() => { notice.hidden = true; deck.focus({preventScroll:true}); action(); });
    b.classList.add('offer');
    notice.append(b);
  }
  function show(title,...children) {
    // The dialog reuses the notice element. Retire only the power hint, not a save warning.
    clearTimeout(hintTimer);
    if (!notice.hidden && notice.textContent === $('restart').title) {
      clearTimeout(timer);
      notice.hidden = true;
      notice.textContent = '';
    }
    RetroChoices.clear();
    if (sheet.hidden) {
      sheet.hidden = false;
      sheet.append(notice);
      document.body.classList.add('modal');
      if (sheet.showModal) { sheet.showModal(); document.body.classList.add('native'); }
      else sheet.setAttribute('open','');
      deck.setAttribute('inert','');
    }
    $('caption').textContent = title;
    content.replaceChildren(...children);
    sheet.scrollTop = 0;
    $('caption').focus();
  }
  function dismiss() {
    RetroChoices.clear();
    if (sheet.hidden) return;
    if (sheet.close) sheet.close(); else sheet.removeAttribute('open');
    sheet.hidden = true;
    document.body.classList.remove('native','modal');
    document.body.append(notice);
    content.replaceChildren();
    deck.removeAttribute('inert');
    if (!deck.hidden) deck.focus({preventScroll:true});
    goOn();
  }
  // A sheet opened over a running game stopped it: the game runs again when the sheet is gone (owner 2026-12-20).
  // A game the player had stopped stays so, and one in the background too.
  let goes = false;
  const stopFor = () => { goes ||= player.state().phase === 'playing'; return player.pause(); };
  function goOn() {
    if (!goes) return;
    goes = false;
    queueMicrotask(() => { if (sheet.hidden && !task && !leaving && !deck.hidden && player.state().phase === 'paused') player.resume(); });
  }
  let task, player, leaving, current, muted = false, effect = 'pixel', audioBlocked = false;
  let restoreSettings = null;
  function confirmAction(title,message,label,action,danger = false,cancel = dismiss) {
    const choices = node('div',null,'choices');
    choices.append(button(T("취소"),cancel,'secondary'),button(label,action,danger ? 'danger' : 'primary'));
    show(title,node('p',message),choices);
  }
  function cancelJob() {
    if (!task) return;
    if (task.locked) { toast(T("저장이 끝날 때까지 기다려 주세요.")); return; }
    const old = task;
    task = null;
    old.controller.abort();
    player?.cancel();
    if (old.recovery) return stopped();
    dismiss();
  }
  // First start: a dark launch screen instead of the light progress sheet.
  const launch = node('div',null,'launch');
  launch.id = 'launch';
  launch.setAttribute('role','status');
  const launchArt = node('div',null,'launchArt'), launchTitle = node('p','VuvoRetro'), launchBar = node('div',null,'launchBar');
  const launchFill = document.createElement('i');
  launchBar.append(launchFill);
  launch.append(launchArt,launchTitle,launchBar);
  document.body.append(launch);
  function launchInfo() {
    if (globalThis.RetroSystemIcons && request.system) launchArt.replaceChildren(RetroSystemIcons.icon(request.system));
    if (request.title) launchTitle.textContent = request.title;
  }
  function launchDone() {
    if (!launch.isConnected || launch.classList.contains('gone')) return;
    launchFill.style.width = '100%';
    launch.classList.add('gone');
    setTimeout(() => launch.remove(),450);
  }
  // The first start ends when the app goes to the back (a game does not start unseen) and begins
  // again when it is seen, instead of leaving the launch screen standing.
  const launching = () => launch.isConnected && !launch.classList.contains('gone');
  let again = false, opened = {}, tries = 0;
  function foreground() {
    if (!again || document.hidden || task || leaving) return;
    again = false;
    open(opened);
  }
  addEventListener('focus',foreground);
  document.addEventListener('visibilitychange',foreground);
  async function work(title,perform,done,retry,locked = false,quiet = false) {
    if (task || leaving) return;
    const owner = task = {controller:new AbortController(),locked};
    const signal = owner.controller.signal;
    const bar = node('progress'), text = node('p',T("준비 중입니다."),'cut');
    bar.setAttribute('aria-label',title);
    if (!quiet) {
      show(title,text,bar);
      if (!locked) content.append(button(T("취소"),cancelJob,'secondary'));
    }
    const onProgress = ({phase,loaded,total},name = '') => {
      if (owner !== task) return;
      if (quiet) launchFill.style.width = Math.max(8,Math.floor(loaded*100/(total || 1)))+'%';
      bar.max = total || 1;
      bar.value = loaded;
      const action = {scan:T("검사"),read:T("읽기"),hash:T("내용 확인"),filter:T("파일 분류"),list:T("ZIP 목록 확인"),unpack:T("압축 풀기")}[phase] || T("준비");
      text.textContent = action+' '+Math.floor(loaded*100/bar.max)+'%  '+name;
    };
    try {
      const result = await perform({signal,onProgress});
      if (task !== owner) return;
      task = null;
      done(result);
    } catch (e) {
      if (task && owner !== task || signal.aborted) return;
      task = null;
      if (quiet && e.name === 'AbortError' && ++tries < 10) {
        again = true;
        if (document.hasFocus()) setTimeout(foreground,300);
        return;
      }
      if (quiet) launchDone();
      if (e.name === 'AbortError') return dismiss();
      if (retry) retry(e);
      else show(T("완료하지 못했습니다"),node('p',e.message),button(T("닫기"),dismiss,'secondary'));
    }
  }
  const dateOf = t => new Date(t).toLocaleString(globalThis.VuvoI18n?.locale,{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'});
  let request = {};
  const activity=RetroScenes.activity();
  function markInput(ev){
    if (!ev.isTrusted || task || leaving || document.hidden || !sheet.hidden || deck.hidden) return;
    if (ev.type==='pointerdown' && !ev.target.closest('[data-key],[data-dpad],#keyboard,#touch,#stick')) return;
    if (ev.type==='keydown' && (ev.repeat || ev.altKey || ev.ctrlKey || ev.metaKey || ev.key==='Escape')) return;
    activity.input(performance.now());
  }
  for (const name of ['pointerdown','keydown']) addEventListener(name,markInput,true);
  document.addEventListener('visibilitychange',()=>{if(document.hidden)activity.phase(false,performance.now())});
  function playedPicture(){
    if (!activity.ready(performance.now()) || request.builtin || request.system==='psp') return;
    // Read only the game's surface, never the activity, controls or overlays.
    const surface=request.system==='arcade' ?
      [...$('display').querySelectorAll('canvas')].find(c=>c.id!=='screen' && c.id!=='touch') : $('screen');
    if (!surface?.width || !surface.height) return;
    const ratio=parseFloat(surface.parentElement?.style.getPropertyValue('--picture-shape')) || surface.width/surface.height;
    const out=document.createElement('canvas');
    for (let edge=320;edge>=64;edge=Math.floor(edge*.75)){
      out.width=Math.max(1,Math.round(edge*Math.min(ratio,1)));
      out.height=Math.max(1,Math.round(edge/Math.max(ratio,1)));
      const ctx=out.getContext('2d');ctx.drawImage(surface,0,0,out.width,out.height);
      const info=RetroScenes.inspect({width:out.width,height:out.height,rgba:ctx.getImageData(0,0,out.width,out.height).data},60,0,2);
      if(info.broken || info.flat || info.text)return;
      const png=out.toDataURL('image/png').split(',')[1];
      if(png && png.length<=21844){globalThis.VuvoRetroEngine?.playedPicture?.(png);return}
    }
  }
  const titleOf = g => request.title || g?.name || T("게임");

  function controls(system) {
    const arcade = system === 'arcade', count = arcade ? player.state().buttons ?? 0 : 0;
    const layoutKey = system+(arcade ? ':'+count : '');
    if (deck.dataset.layout === layoutKey) return;
    deck.dataset.layout = layoutKey;
    const shown = name => !arcade || !ARCADE_BUTTONS.includes(name) || ARCADE_BUTTONS.indexOf(name) < count;
    const input = RetroEngines.inspect(system).features.input.filter(shown);
    const guide = deck.querySelector('.key-guide');
    const {labels,bindings} = RetroInput.layout(system);
    if (arcade) Object.assign(labels,ARCADE_LABELS);
    if (system === 'psp') Object.assign(labels,PSP_LABELS);
    if (system === 'msx' && RetroDiscGame.onDisk()) labels.A='A';
    $('stick').hidden = system !== 'psp';
    deck.dataset.system = system;
    deck.dataset.buttons = String(count);
    deck.classList.toggle('arcade',arcade);
    // Mega Drive: six face buttons, so C (R) and Z (L) join A, B, X and Y and nothing is a shoulder.
    const six = system === 'md';
    for (const [key,wing] of [['L','.wing.left'],['R','.wing.right']]) {
      const el = deck.querySelector('[data-key="'+key+'"]');
      el.classList.toggle('shoulder',!six);
      if (six) deck.querySelector('.actions').append(el);
      else if (!el.parentElement.matches(wing)) deck.querySelector(wing).prepend(el);
    }
    deck.classList.toggle('six',six);
    deck.classList.toggle('compact',six || !input.includes('L'));
    deck.classList.toggle('diamond',!six && input.includes('X'));
    deck.classList.toggle('sega',system === 'sms' || system === 'gg');
    guide.replaceChildren();
    for (const el of deck.querySelectorAll('[data-key]')) {
      const name = el.dataset.key;
      el.hidden = !input.includes(name);
      if (el.hidden) continue;
      el.textContent = arcade ? labels[name] : labels[name].toUpperCase();
      el.classList.toggle('word',el.textContent.length > 2);
      el.title = (labels[name] === 'PAUSE' ? T("본체 PAUSE") : arcade && /^\d$/.test(labels[name]) ? T("버튼 {0}", [labels[name]]) : labels[name])+' ('+bindings[name]+')';
      el.setAttribute('aria-label',el.title);
    }
    for (const [name,code] of Object.entries(bindings)) {
      if (name !== 'Move' && name !== 'Pause' && !input.includes(name)) continue;
      const hint = node('span',labels[name]);
      hint.prepend(node('kbd',code));
      guide.append(hint);
    }
  }
  const systemName = s => s === 'arcade' ? T("아케이드") : s === 'psx' ? 'PS1' : s.toUpperCase();
  function showPlaying(g) {
    const title = systemName(g.system)+' · '+titleOf(g);
    $('screen').setAttribute('aria-label',T("{0} 게임 화면", [title]));
    const board = $('display').querySelector('.arcade-screen');
    if (board) { board.setAttribute('role','img'); board.setAttribute('aria-label',T("{0} 게임 화면", [title])); }
    $('playing').title = $('playing').textContent = title;
    $('playing').setAttribute('aria-label',title);
  }
  // Error handling owns the sheet until a new launch succeeds or the Activity closes.
  let stoppedByError = false, pendingFailure = false, emptySince = 0;
  function stopped(reason) {
    if (leaving || stoppedByError && !sheet.hidden) return;
    stoppedByError = true;
    pendingFailure = false;
    restoreSettings = null;
    goes = again = false;
    launchDone();
    notice.hidden = true;
    RetroKeyboard.clear();
    $('stopped').hidden = true;
    deck.classList.remove('paused');
    if (current) {
      deck.hidden = false;
      document.body.classList.add('inGame');
    }
    const retry = restart => {
      if (task || leaving) return;
      stoppedByError = false;
      open({restart,protectAuto:true});
      if (task) task.recovery = true;
    };
    show(T("게임이 멈췄습니다"),node('p',reason || T("엔진이 멈췄습니다. 기존 저장은 그대로입니다.")),
      button(T("마지막 저장부터 다시"),() => retry(false),'primary'),
      button(T("처음부터"),() => retry(true),'secondary'),button(T("나가기"),quit,'secondary'));
  }
  function checkScreen() {
    // A failure during a save or settings operation must outlive its progress sheet.
    if (pendingFailure && !task && !leaving) {
      pendingFailure = false;
      const state = player.state();
      if (state.failed) return phase(state);
    }
    if (document.hidden || task || leaving || again || launching() || !deck.hidden || !sheet.hidden) {
      emptySince = 0;
      return;
    }
    const now = performance.now();
    if (!emptySince) emptySince = now;
    else if (now - emptySince >= 2000) stopped(T("게임 화면을 표시할 수 없습니다."));
  }
  setInterval(checkScreen,250);
  function phase(s) {
    activity.phase(s.phase==='playing' && !document.hidden,performance.now());
    if (s.phase === 'paused' || s.phase === 'closing' || s.failed) hint?.stop();
    if (leaving || s.phase === 'loading' || s.phase === 'closing') return;
    if (stoppedByError) return;
    if (s.failed) {
      if (task) { pendingFailure = true; return; }
      return stopped(typeof s.problem === 'string' ? s.problem : null);
    }
    const playing = s.phase === 'playing';
    const visible = playing || s.phase === 'paused';
    deck.hidden = !visible;
    document.body.classList.toggle('inGame',visible);
    if (visible) controls(s.system);
    $('stopped').hidden = playing;
    deck.classList.toggle('paused',visible && !playing);
    icon($('pause'),playing ? 'pause' : 'play',playing ? T("일시정지") : T("계속하기"));
    if (visible) showPlaying(s);
    paintDisc();
    if (!playing) RetroKeyboard.clear();
    if (visible) RetroKeyboard.game(RetroComputers.has(s.system) ? RetroDiscGame.keyboard() : null);
  }
  // A game on several discs: which one is in, and a press puts in the next (owner 2026-12-20).
  function nextDisc() {
    const o = player?.options?.().find(o => o.label === T("디스크"));
    const all = o ? o.choices.filter(c => c[1] !== T("빈 디스크")).map(c => c[0]) : [];
    return all.length > 1 ? {o,all,at:all.indexOf(o.value)} : null;
  }
  function paintDisc() {
    const d = nextDisc(), b = $('disc');
    $('discGroup').hidden=b.hidden=!d;
    $('discPick').setAttribute('aria-label',T('디스크'));
    $('discGroup').setAttribute('aria-label',T('디스크'));
    if (!d) return;
    b.textContent = (d.at < 0 ? '–' : d.at+1)+'/'+d.all.length;
    b.title = T("{0}번 디스크", [d.at+1]);
    b.setAttribute('aria-label',T("디스크")+' '+b.textContent);
  }
  function discText(d,i) {
    const n=T('{0}번 디스크',[i+1]),name=d.o.choices.find(c=>c[0]===d.all[i])?.[1];
    return name&&name!==n?n+' · '+name:n;
  }
  addEventListener('vuvoretro-disc',()=>{
    paintDisc();const d=nextDisc();
    if(d&&d.at>=0)toast(discText(d,d.at),2100);
  });
  let changingDisk=false;
  async function changeDisk(d,i,unit=0,owner=null){
    if(changingDisk||!d||leaving||task)return;
    changingDisk=true;
    try{
      const ok=await d.o.set(d.all[i],unit);
      if(leaving||owner&&!owner.isConnected)return;
      if(owner)dismiss();
      paintDisc();
      toast(ok?discText(d,i):T('디스크를 바꾸지 못했습니다.'),2100);
    } finally {changingDisk=false}
  }
  $('disc').onclick=()=>{
    const d=nextDisc();
    if(d)changeDisk(d,(d.at+1)%d.all.length);
    deck.focus({preventScroll:true});
  };
  function chooseDisk(){
    const d=nextDisc();if(!d||leaving)return dismiss();
    const list=node('div',null,'diskList'),buttons=[];
    const dual=current.system==='apple2';
    const drive=({ko:'드라이브',ja:'ドライブ',zh:'驱动器',fr:'Lecteur',de:'Laufwerk',es:'Unidad',pt:'Unidade'})[VuvoI18n.lang]||'Drive';
    for(let unit=0;unit<(dual?2:1);unit++){
      if(dual)list.append(node('h3',drive+' '+(unit+1)));
      for(let i=0;i<d.all.length;i++){
        const selected=unit?+d.all[i]===d.o.second:i===d.at;
        const title=discText(d,i);
        const b=button((selected?'✓  ':'')+title,()=>changeDisk(d,i,unit,list),'secondary');
        b.title=title;b.setAttribute('aria-pressed',String(selected));
        buttons.push(b);list.append(b)
      }
    }
    show(T('디스크'),list);
    const focus=b=>{b.focus({preventScroll:true});b.scrollIntoView({block:'nearest'})};
    focus(buttons[Math.max(0,d.at)]);
    function move(n){focus(buttons[(buttons.indexOf(document.activeElement)+n+buttons.length)%buttons.length])}
    list.onkeydown=e=>{
      if(['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(e.code)){
        e.preventDefault();e.stopPropagation();move(['ArrowUp','ArrowLeft'].includes(e.code)?-1:1)
      }
    };
    let prev=-1,waiting;
    function pad(){
      if(!list.isConnected)return;
      const g=Array.from(navigator.getGamepads?.()||[]).find(Boolean);
      const key=g?g.buttons[1]?.pressed?4:g.buttons[0]?.pressed?3:g.buttons[12]?.pressed||g.axes[1]<-.6?1:g.buttons[13]?.pressed||g.axes[1]>.6?2:0:0;
      if(!key&&waiting){const press=waiting;waiting=null;press();return}
      if(!key)prev=0;
      if(!prev&&key){
        prev=key;
        if(key<3)move(key===1?-1:1);
        else if(key===4)waiting=dismiss;
        else if(buttons.includes(document.activeElement)){const b=document.activeElement;waiting=()=>b.click()}
      }
      requestAnimationFrame(pad)
    }
    requestAnimationFrame(pad);
  }
  $('discPick').onclick=()=>{
    if(!sheet.hidden||task||leaving||changingDisk||!nextDisc())return;
    work(T('디스크'),stopFor,chooseDisk,()=>{dismiss();toast(T('디스크를 바꾸지 못했습니다.'))});
  };

  // The handed-over files, as File objects (names as the VuvoRetro app gave them).
  async function handedFiles(signal) {
    const res = await fetch('../vr/request.json',{signal,cache:'no-store'});
    if (!res.ok) throw new Error(T("VuvoRetro 앱에서 받은 게임 정보가 없습니다."));
    request = await res.json();
    if (request.system === 'psp' && RetroPspNative.here || ['psx','dos'].includes(request.system)) return [];
    if (request.version !== 1 || !Array.isArray(request.files) || !request.files.length && !request.builtin) throw new Error(T("지원하지 않는 실행 요청입니다."));
    const files = [];
    if (request.files.reduce((n,f) => n+Math.max(0,f.size || 0),0) > 2**30) throw new Error(T("지원하는 게임 용량을 넘었습니다."));
    for (let i = 0; i < request.files.length; i++) {
      const r = await fetch('../vr/file/'+i,{signal,cache:'no-store'});
      if (!r.ok) throw new Error(T("게임 파일을 읽지 못했습니다. VuvoRetro에서 다시 열어 주세요."));
      files.push(new File([await r.blob()],String(request.files[i].name || 'game')));
    }
    return files;
  }
  // Demos and examples packed in this app (the VuvoRetro app names them).
  async function builtinOf(io) {
    const name = String(request.builtin);
    if (name === 'starlane') return RetroNds.example(io);
    if (name === 'arcade-example') {
      const ex = globalThis.RetroArcadeExample;
      const bytes = Uint8Array.from(atob(ex.zip),c => c.charCodeAt(0));
      if (bytes.length !== ex.size || await RetroArcadePlayer.sha256(bytes) !== ex.sha256) throw new Error(T("내장 예제 파일이 손상되었습니다."));
      const cat = RetroArcade.catalog(await RetroMame.loadCatalog({base:'data/',signal:io.signal,onProgress() {}}));
      const [r] = await RetroArcade.inspect([new File([bytes],ex.name)],cat,{signal:io.signal});
      if (r?.status !== 'ready' || r.set !== ex.set) throw new Error(T("내장 예제를 확인하지 못했습니다."));
      return {arcade:true,result:r,title:ex.title,example:true};
    }
    const id = name.startsWith('demo:') ? name.slice(5) : '';
    const demo = (globalThis.RetroDemos || []).find(d => d.id === id);
    if (!demo) throw new Error(T("이 예제는 이 버전의 VuvoRetro Engine에 없습니다. 두 앱을 최신으로 업데이트해 주세요."));
    return (await RetroCarts.scanBuiltin(demo,io))[0];
  }
  async function entryOf(files,io) {
    if (request.system === 'psp' && RetroPspNative.here) return {psp:true,title:request.title};
    if (request.builtin) return builtinOf(io);
    if (['psx','dos'].includes(request.system)) return RetroDiscGame.entry(request.files,request.title,(part,n) => fetch('../vr/'+part+'/'+n,{signal:io.signal,cache:'no-store'}),request.system);
    if (RetroComputers.has(request.system)) return RetroDiscGame.computer(files,request,io);
    if (request.system === 'arcade') {
      const cat = RetroArcade.catalog(await RetroMame.loadCatalog({base:'data/',signal:io.signal,
        onProgress:(what,i,n) => io.onProgress({phase:'catalog',loaded:i+1,total:n},T("아케이드 목록"))}));
      const found = await RetroArcade.inspect(files,cat,{signal:io.signal});
      const ready = found.flatMap(x => x.choices ?? [x]).filter(x => x.status === 'ready');
      const r = ready.find(x => request.set && x.set === request.set) ?? ready[0];
      if (!r) throw new Error(T("이 아케이드 게임에 필요한 파일이 모두 오지 않았습니다. VuvoRetro에서 다시 열어 주세요."));
      return {arcade:true,result:r,title:r.title || request.title};
    }
    let file = files[0];
    if (request.member > 0) {
      // A game inside a ZIP: the VuvoRetro app passes the ZIP and the member position.
      const member = (await RetroArchives.list(file,io))[request.member - 1];
      if (!member) throw new Error(T("ZIP 안에서 게임을 찾지 못했습니다."));
      file = await RetroArchives.unpack(member,io);
    }
    const entries = await RetroCarts.scan(file,{...io,bundle:request.bundle === true});
    // The VuvoRetro app names the game by system and start position; the index is the fallback.
    // A folder game not read yet is named by its file extension, so GB and GBC count as one family.
    const family = s => /^gbc?$/.test(s || '') ? 'gb' : s;
    const entry = entries.find(e => e.kind === 'cartridge' && e.system === request.system &&
      request.offset >= 0 && e.offset === request.offset) ??
      entries.find(e => e.kind === 'cartridge' && family(e.system) === family(request.system)) ?? entries[request.entry | 0];
    if (!entry) throw new Error(T("이 파일에서 게임을 찾지 못했습니다."));
    if (entry.system && request.system && family(entry.system) !== family(request.system)) throw new Error(T("VuvoRetro가 알려 준 기종과 파일이 다릅니다."));
    return entry;
  }
  let files;
  function open(options = {}) {
    if (task || leaving) return;
    opened = options;
    let starting = false;
    if (!muted) enableAudio();
    work(T("게임 열기"),async io => {
      const first = !files;
      files ??= await handedFiles(io.signal);
      if (first && request.fromStart) options = {...options,fromStart:true,restart:true,replaceAuto:true};
      launchInfo();
      const entry = await entryOf(files,io);
      hint?.stop();
      hint = request.system==='msx' && RetroDiscGame.onDisk() ? diskHint() : null;
      if(request.system==='apple2'){
        appleKey='vuvo.apple.options.'+entry.id;
        applePrefs=0;
        try{applePrefs=(+localStorage.getItem(appleKey))&127}catch{}
        sendApplePrefs();
      }
      starting = true;
      const game = await player.start(entry,{...io,confirm:true,...options});
      return {...game,entry};
    },item => {
      current = item;
      if(item.system==='apple2'){effect=player.state().effect??effect;sendApplePrefs()}
      VuvoPads.init(item.system||player.state().system,item.id||player.state().id,hardwareAction);
      phase(player.state());
      marks.game(player.state().system+':'+player.state().id);
      dsView();
      dismiss();
      launchDone();
      if (item.migrated) toast(globalThis.VuvoI18n?.lang === 'ko' ?
        '이전 이어하기는 보관했습니다. 게임 안에서 저장한 곳부터 불러올 수 있어요.' :
        'Your old snapshot is kept. Use Load in the game to continue from its own save.');
      else if (item.notice) toast(item.notice);
      else if (item.entry?.arcade && !item.canSave) toast(T("이 기판은 상태 저장을 지원하지 않습니다. 닫으면 진행이 남지 않습니다."));
      else if (audioBlocked && !muted) toast(T("소리가 들리지 않으면 게임 화면을 한 번 눌러 주세요."));
    },e => {
      if (options.protectAuto || starting && (!current || player.state().failed)) return stopped(e.message);
      if (e.code === 'RESTORE' && !options.restart) {
        confirmAction(T("이어하기 실패"),T("{0} · 기존 저장본은 그대로 두고 처음부터 시작할까요? 새 진행은 수동으로 저장하세요.", [titleOf(current)]),
          T("처음부터"),() => open({restart:true}));
      } else {
        show(T("게임을 열지 못했습니다"),node('p',e.message),
          button(T("다시 시도"),() => open(options),'primary'),button(T("닫기"),quit,'secondary'));
      }
    },false,launching());
  }
  function menu() {
    if (task || leaving || !current) return;
    const g = current;
    work(T("저장 기록 확인"),async () => { await stopFor(); return g.system === 'psp' ? player.row() : RetroLibrary.get(g); },row => {
      const select = RetroChoices.create(T("화면 효과"),
        [['pixel',T("픽셀")],['smooth',T("부드럽게")],['crt',T("CRT 주사선")]],player.state().effect ?? effect,
        value => {effect=value;if(g.system==='apple2')sendApplePrefs();return player.effect(value)});
      const machine = g.system === 'msx' && RetroDiscGame.machineName();
      const title = machine ? machine+' · '+titleOf(g) : titleOf(g);
      show(T("저장과 설정"),node('strong',title,'cut'),node('h3',T("화면 효과")),select,...machineSection(g),node('h3',T("터치 조작")),touchSection(),node('h3',T("저장 칸")));
      if (player.state().autoProtected) content.append(node('small',T("기존 이어하기 보호 중 · 수동 저장을 사용하세요.")));
      const why = player.state().saveWhy;
      if (why) content.append(node('p',why));
      for (const slot of why ? [] : RetroLibrary.slots) {
        const auto = slot === 'auto', name = slot === 'before' ? T('다시 시작 전') : auto ? T("이어하기") : T("{0}번", [slot]);
        const saved = row?.slots[slot];
        const line = node('div',null,'row'), label = node('div',null,'meta');
        label.append(node('strong',name),node('small',saved ? dateOf(saved.savedAt) : T("비어 있음")));
        line.append(label);
        if (!auto && slot !== 'before') line.append(button(T("저장"),() => confirmAction(T("{0} 저장", [name]),
          title+' · '+(saved ? T("이 칸을 현재 진행으로 덮어쓸까요?") : T("현재 진행을 이 칸에 저장할까요?")),T("저장"),() =>
            work(T("저장 중"),() => player.save(slot),result => {
              dismiss();
              toast(result.persistent ? T("{0} 칸에 저장했습니다.", [name]) : T("이 화면에만 임시 저장했습니다."));
            },null,true)),'secondary','save',T("{0} {1} 저장", [title, name])));
        if (saved) line.append(button(T("불러오기"),() =>
          confirmAction(T("{0} 불러오기", [name]),T("{0} · 현재 진행을 이 저장본으로 바꿀까요? 기존 이어하기는 유지됩니다.", [title]),
            T("불러오기"),() => open({slot})),'primary',null,T("{0} {1} 불러오기", [title, name])));
        content.append(line);
      }
      // A DOS game saves into files of its own, as on the PC: starting it again leaves them alone.
      if (g.system === 'dos') content.append(button(T('시작 프로그램 고르기'),() =>
        confirmAction(T('시작 프로그램 고르기'),T('프로그램 목록을 다시 열까요?'),T('목록 보기'),() =>
          work(T('목록 보기'),() => player.reset(true),() => { dismiss(); player.resume(); },null,true),true),'secondary'));
      content.append(button(T("엔진 정보와 고지"),about,'secondary','info'));
    });
  }
  // Settings only one system has, in the same sheet (2026-12-19). A system without any adds nothing.
  let applePrefs=0,appleKey='';
  function sendApplePrefs(){
    globalThis.VuvoApplePrefs=effect==='crt'?applePrefs&~8:applePrefs;
  }
  function appleSettings(){
    const field=(label,values,shift,mask)=>({
      label,choices:values.map((s,i)=>[String(i),s]),value:String((applePrefs>>shift)&mask),
      set(n){
        applePrefs=(applePrefs&~(mask<<shift))|((+n&mask)<<shift);
        sendApplePrefs();
        try{localStorage.setItem(appleKey,String(applePrefs))}catch{toast(T('저장 실패'))}
      }
    });
    return [
      field(T('화면 방식'),[T('컬러(RGB)'),T('컬러(합성, 선명)'),T('컬러(TV)'),T('흑백'),T('녹색'),T('호박색')],0,7),
      field(T('줄 효과'),[T('끔'),T('켬')],3,1),
      field(T('디스크 빨리 읽기'),[T('켬'),T('끔')],4,1),
      field(T('본체 속도'),['1×','1.5×','2×','4×'],5,3)
    ];
  }
  function machineSection(g) {
    const options = player.options?.() ?? [];
    if (RetroComputers.has(g.system)) options.push(...RetroDiscGame.options(hardware => {
      const previous = [...content.childNodes], title = $('caption').textContent, scroll = sheet.scrollTop;
      const restore = () => {
        restoreSettings = null;
        show(title,...previous);
        sheet.scrollTop = scroll;
      };
      restoreSettings = restore;
      confirmAction(T("처음부터 다시 시작"),
        T("{0} · 본체 구성을 바꾸면 게임이 처음부터 시작됩니다. 바꿀까요?", [titleOf(g)]),T("다시 시작"),() => {
          restoreSettings = null;
          open({restart:true,replaceAuto:!player.state().autoProtected,hardware});
        },true,restore);
      return false;
    }));
    if(g.system==='apple2')options.push(...appleSettings());
    if (!options.length) return [];
    const box = node('div',null,'touchSet');
    for (const o of options) {
      const row = node('div',null,'touchRow');
      const select = RetroChoices.create(o.label,o.choices,o.value,value => {
        const result = o.set(value);
        if (result === false) return false; // hardware choices commit only when restarted
        return Promise.resolve(result).then(ok => { paintDisc(); return ok; });
      });
      row.append(node('span',o.label),select);
      box.append(row);
      if (o.note) box.append(node('small',o.note));
    }
    return [node('h3',T("{0} 설정", [systemName(g.system)])),box];
  }
  // Touch controls (2026-12-18): size, see-through, height, distance from the edge, vibration and
  // turbo buttons. Changes show at once on the buttons behind this sheet.
  function touchSection() {
    const t = RetroInput.touch, box = node('div',null,'touchSet');
    function slider(label,key,min,max,step,show) {
      const row = node('label',null,'touchRow'), value = node('output');
      const input = node('input');
      Object.assign(input,{type:'range',min,max,step,value:t.get()[key]});
      const paint = () => { value.textContent = show(+input.value); };
      input.oninput = () => { t.set({[key]:+input.value}); paint(); };
      paint();
      row.append(node('span',label),input,value);
      return row;
    }
    const vib = RetroChoices.create(T("진동"),[['off',T("끄기")],['light',T("약하게")],['strong',T("강하게")]],
      t.get().vibrate,vibrate => t.set({vibrate}));
    const vibRow = node('div',null,'touchRow');
    vibRow.append(node('span',T("진동")),vib);
    const turbo = node('div',null,'touchTurbo');
    turbo.append(node('span',T("자동 발사")));
    for (const el of deck.querySelectorAll('.wing [data-key]')) {
      const key = el.dataset.key;
      if (el.hidden || !['A','B','X','Y','L','R','L2','R2'].includes(key)) continue;
      const pick = node('input'), tag = node('label');
      pick.type = 'checkbox';
      pick.checked = t.get().turbo.includes(key);
      pick.onchange = () => {
        const now = t.get().turbo.filter(k => k !== key);
        t.set({turbo:pick.checked ? [...now,key] : now});
      };
      tag.append(pick,document.createTextNode(el.textContent.trim() || key));
      turbo.append(tag);
    }
    box.append(
      slider(T("버튼 크기"),'fit',0.6,1,0.05,v => Math.round(v*100)+'%'),
      slider(T("진하기"),'opacity',0.2,1,0.05,v => Math.round(v*100)+'%'),
      slider(T("높이"),'lift',-60,160,5,v => (v > 0 ? '+' : '')+v),
      ...(RetroComputers.has(current?.system) ? [node('small',({
        ko:'높이는 패드와 키보드에 함께 적용됩니다.',ja:'高さはパッドとキーボードの両方に適用されます。',
        zh:'高度同时适用于手柄和键盘。',es:'La altura se aplica al mando y al teclado.',
        pt:'A altura vale para o controle e o teclado.',fr:'La hauteur règle la manette et le clavier.',
        de:'Die Höhe gilt für Controller und Tastatur.'
      })[VuvoI18n.lang] || 'Height applies to both the pad and keyboard.')] : []),
      slider(T("안쪽으로"),'inset',0,120,5,v => String(v)),
      vibRow,turbo,VuvoPads.visibility(),button(VuvoPads.title(),()=>VuvoPads.open(),'secondary'),
      button(T("기본값으로"),() => { t.set(null); dismiss(); toast(T("터치 조작을 기본값으로 되돌렸습니다.")); },'secondary'));
    return box;
  }
  function about() {
    const docs = [['VuvoRetro Engine',T("VuvoRetro Engine은 GNU General Public License 3.0 이상으로 배포하는 자유 소프트웨어입니다. 소스와 빌드 방법: https://github.com/lovecrdm77/VuvoRetroEngine")]];
    if (globalThis.RetroSnesNotices) docs.push(['SNES · bsnes',globalThis.RetroSnesNotices]);
    if (globalThis.RetroCoreNotices) docs.push(['Mega Drive · BlastEm',RetroCoreNotices.md],['PC Engine · Geargrafx',RetroCoreNotices.pce],['PS1 · PCSX ReARMed',RetroCoreNotices.psx],['MSX · blueMSX',RetroCoreNotices.msx],['Apple II · AppleWin',RetroCoreNotices.apple2],['DOS · DOSBox Pure',RetroCoreNotices.dos]);
    if (globalThis.RetroNotices) docs.push([T("게임기 엔진 고지"),globalThis.RetroNotices]);
    if (globalThis.RetroMelonNotice) docs.push(['NDS · melonDS',RetroMelonNotice]);
    if (globalThis.RetroNdsAssets?.notices) docs.push(['NDS · SkyEmu',RetroNdsAssets.notices]);
    if (RetroPspNative.here) docs.push(['PSP · PPSSPP',T("PSP 게임은 PPSSPP(https://www.ppsspp.org)로 실행합니다. Copyright (c) 2012- PPSSPP Project, GNU General Public License 2.0 이상. VuvoRetro Engine은 게임 화면에 자체 조작 화면을 얹었습니다.")]);
    if (globalThis.RetroArcadeNotices?.about) docs.push([T("아케이드 · MAME"),RetroArcadeNotices.about]);
    const boxes = docs.map(([t,text]) => { const d = node('details',null,'arcadeList'); d.append(node('summary',t),node('pre',text)); return d; });
    show(T("엔진 정보와 고지"),...boxes,button(T("닫기"),dismiss,'primary'));
  }
  let padSaving=false,padLost=false;
  async function hardwareAction(action,text){
    if(action==='note')return toast(text);
    if(action==='lost'){
      goes=false;padLost=true;
      if(player.state().phase==='playing')await player.pause().catch(e=>toast(e.message));
      return toast(text,2200)
    }
    if(!current||task||leaving||!sheet.hidden||padSaving)return;
    if(action==='pause')return toggle();
    if(action==='exit')return leave();
    if(action==='save'){
      if(player.state().autoProtected||player.state().saveWhy)return menu();
      const run=player.state().phase==='playing';
      padSaving=true;padLost=false;
      try{
        await player.settle();toast(T("{0} 칸에 저장했습니다.",[T("이어하기")]),1800);
        if(run&&!padLost&&!document.hidden&&!leaving&&sheet.hidden)player.resume()
      }catch(e){toast(e.message)}finally{padSaving=false}
    }
  }
  function toggle() {
    if (task || leaving) return;
    if (player.state().phase === 'playing') player.pause().catch(e => toast(e.message));
    else player.resume();
  }
  function enableAudio() {
    // The app's WebView allows sound without a tap (setMediaPlaybackRequiresUserGesture(false)).
    if (navigator.userActivation?.isActive === false && !native) return;
    Promise.resolve(player.unlockAudio()).then(ok => { audioBlocked = !ok; });
  }
  function quit() {
    leaving ||= Promise.resolve();
    if (native?.close) native.close();
    else window.close();
  }
  function leave(confirmed = false) {
    if (leaving || task) return;
    if (deck.hidden) return quit();
    if (confirmed !== true && player.state().autoProtected) {
      stopFor().catch(e => toast(e.message));
      confirmAction(T("VuvoRetro로 돌아가기"),T("{0} · 기존 이어하기를 보호하고 있습니다. 수동으로 저장하지 않은 진행은 사라집니다.", [titleOf(current)]),
        T("나가기"),() => { goes = false; dismiss(); leave(true); },true);
      return;
    }
    // settle() synchronously announces a pause, including for PSP. Set the
    // exit guard before asking it to save, and keep the last frame until finish().
    if (!$('stopped').hidden) $('stopped').hidden = true;
    deck.classList.remove('paused');
    RetroKeyboard.clear();
    const delay = setTimeout(() => toast(T("저장 중")),700);
    goes ||= confirmed !== true && player.state().phase === 'playing';
    leaving = Promise.resolve().then(async () => {
      if (confirmed !== true) await player.settle();
      try { playedPicture(); } catch { /* A picture must never block leaving. */ }
        await player.close({keepFrame:true});
      clearTimeout(delay);
      quit();
    }).catch(e => {
      clearTimeout(delay);
      notice.hidden = true;
      leaving = null;
      phase(player.state());
      // The progress would be gone with this screen: the player decides.
      show(T("저장하지 못했습니다"),node('p',e.message),
        button(T("다시 시도"),() => { const go = goes; goes = false; dismiss(); goes = go; leave(); },'primary'),
        button(T("저장하지 않고 나가기"),() => { goes = false; dismiss(); leave(true); },'danger'),
        button(T("계속하기"),dismiss,'secondary'));
    });
  }
  function back() {
    if(VuvoPads.close())return true;
    if (stoppedByError || task?.recovery) { quit(); return true; }
    if (RetroChoices.close(true)) return true;
    if (restoreSettings) { restoreSettings(); return true; }
    if (launching()) { cancelJob(); quit(); return true; }
    if (task) { cancelJob(); return true; }
    if (!sheet.hidden) { if (deck.hidden) quit(); else dismiss(); return true; }
    if (leaving) return true;
    leave();
    return true;
  }
  function background() {
    if (stoppedByError || leaving) return leaving;
    if (sheet.hidden || task) goes = false;
    if (task && !task.locked) { again = launching(); cancelJob(); }
    return player?.pause();
  }
  $('menu').onclick = menu;
  function restartGame() {
    if (task || leaving || !current || deck.hidden || !sheet.hidden) return;
    const g=current;
    confirmAction(T('다시 시작'),T("게임을 처음부터 다시 시작합니다. 지금 진행은 '다시 시작 전' 기록으로 남깁니다."),T('다시 시작'),() => {
      work(T('다시 시작 전'),async () => {
        await player.pause();
        const result=await player.save('before');
        if (!result?.persistent) throw Error(T('기록을 보관하지 못해 다시 시작하지 않았습니다.'));
      },() => open({restart:true,replaceAuto:true}),err => show(T('다시 시작할 수 없습니다'),node('p',err.message),button(T('닫기'),dismiss,'secondary')),true);
    },true);
  }
  const powerButton = $('restart');
  powerButton.title = T('다시 시작(전원 껐다 켜기)');
  let explained = false;
  const stopHint = () => clearTimeout(hintTimer);
  powerButton.addEventListener('pointerdown',e => {
    stopHint();
    explained = false;
    if (e.isPrimary && e.button === 0) {
      powerButton.setPointerCapture(e.pointerId);
      hintTimer = setTimeout(() => {
        if (sheet.hidden && !deck.hidden) { explained = true; toast(powerButton.title); }
      },550);
    }
  });
  for (const event of ['pointerup','pointercancel','lostpointercapture']) powerButton.addEventListener(event,stopHint);
  powerButton.oncontextmenu = e => e.preventDefault();
  powerButton.onclick = e => {
    stopHint();
    if (!explained || !e.detail) restartGame();
    explained = false;
  };
  $('continue').onclick = $('pause').onclick = toggle;
  $('leave').onclick = () => leave();
  $('leave').title = T("VuvoRetro로 돌아가기");
  $('leave').setAttribute('aria-label',T("VuvoRetro로 돌아가기"));
  $('sound').onclick = () => {
    muted = !muted;
    player.mute(muted);
    icon($('sound'),muted ? 'mute' : 'volume',muted ? T("소리 켜기") : T("음소거"));
    $('sound').setAttribute('aria-pressed',String(muted));
    if (!muted) enableAudio();
    deck.focus();
  };
  // The keyboard of a home computer: pad, pad and the keys this game uses, whole keyboard.
  const KEY_MODES = {pad:T("패드"),few:T("패드 + 자주 쓰는 키"),full:T("전체 키보드")};
  RetroKeyboard.attach({box:$('keyboard'),root:deck,screen:$('screen'),active:() => player?.state().phase === 'playing',
    haptic() {
      const how = RetroInput.touch.get().vibrate;
      try { if (how !== 'off') globalThis.VuvoRetroEngine?.haptic?.(how === 'strong' ? 3 : 1); } catch {}
    },
    changed(mode) { $('keys').hidden = !RetroComputers.has(deck.dataset.system); $('keys').setAttribute('aria-pressed',String(mode !== 'pad')); }});
  $('keys').onclick = () => { toast(KEY_MODES[RetroKeyboard.next()]); deck.focus({preventScroll:true}); };
  // Auto fire on/off (2026-12-18): the buttons chosen in the menu repeat while held.
  const autoButton = $('autofire');
  function autoNames() {
    return [...deck.querySelectorAll('.wing [data-key]')].filter(el => !el.hidden && RetroInput.touch.get().turbo.includes(el.dataset.key))
      .map(el => el.textContent.trim() || el.dataset.key);
  }
  function paintAuto() {
    const on = RetroInput.touch.get().auto;
    autoButton.setAttribute('aria-pressed',String(on));
    icon(autoButton,'auto',on ? T("자동 발사 끄기") : T("자동 발사 켜기"));
  }
  autoButton.onclick = () => {
    const on = !RetroInput.touch.get().auto;
    RetroInput.touch.set({auto:on});
    paintAuto();
    const names = autoNames();
    toast(on ? (names.length ? T("자동 발사 켬 · 누르고 있으면 {0} 연타", [names.join(', ')]) : T("자동 발사 켬 · 저장과 설정에서 버튼을 고르세요.")) : T("자동 발사 끔"));
    deck.focus({preventScroll:true});
  };
  paintAuto();
  // Fast forward (owner 2026-12-20): every game at twice its speed, for long talks and waits. Off at each start.
  $('fast').onclick = () => {
    const on = $('fast').getAttribute('aria-pressed') !== 'true';
    player.speed(on ? 2 : 1);
    $('fast').setAttribute('aria-pressed',String(on));
    icon($('fast'),'fast',on ? T("빨리 감기 끄기") : T("빨리 감기 켜기"));
    toast(on ? T("빨리 감기 켬 · 최대 2배 속도") : T("빨리 감기 끔"));
    deck.focus({preventScroll:true});
  };
  // Marks (owner 2026-12-24): the two buttons over the right-hand controls. They act as they go down, like the game's own.
  let marks;
  for (const [id,label] of [['mark',T("마크")],['recall',T("리콜")]]) {
    const b = $(id), act = () => { if (!task && !leaving && sheet.hidden && player.state().phase === 'playing') marks[id](); };
    b.title = label;
    b.setAttribute('aria-label',label);
    b.addEventListener('pointerdown',e => {
      e.stopPropagation();
      if (e.button) return;
      e.preventDefault();
      b.classList.add('held');
      const how = RetroInput.touch.get().vibrate;
      try { if (how !== 'off') globalThis.VuvoRetroEngine?.haptic?.(how === 'strong' ? 3 : 1); } catch {}
      act();
    });
    for (const event of ['pointerup','pointercancel','pointerleave']) b.addEventListener(event,() => b.classList.remove('held'));
    b.onclick = e => { if (!e.detail) act(); };  // from a keyboard or a reader of the screen
    b.oncontextmenu = e => e.preventDefault();
  }
  // The two screens of a DS game sideways: one of them large, or both alike (owner 2026-12-24). Kept for each game.
  const DS_VIEWS = {top:T("위 화면 크게"),bottom:T("아래 화면 크게"),both:T("두 화면 같게")};
  function dsView(next) {
    const s = player.state(), b = $('dsview');
    b.hidden = s.system !== 'nds';
    if (b.hidden) return;
    const key = 'vuvo.ds.view.'+s.id, names = Object.keys(DS_VIEWS);
    let view = deck.dataset.dsview;
    if (next) {
      view = names[(names.indexOf(view)+1)%names.length];
      try { localStorage.setItem(key,view); } catch {}
      toast(DS_VIEWS[view],1500);
    } else try { view = localStorage.getItem(key); } catch {}
    if (!names.includes(view)) view = 'top';
    deck.dataset.dsview = view;
    icon(b,'ds-'+view,DS_VIEWS[view]);
  }
  $('dsview').onclick = () => { dsView(true); deck.focus({preventScroll:true}); };
  $('dismiss').onclick = back;
  sheet.addEventListener('cancel',e => { if (e.target !== sheet) return; e.preventDefault(); back(); });
  window.addEventListener('keydown',e => {
    if (e.isComposing || e.ctrlKey || e.altKey || e.metaKey || e.defaultPrevented || e.shiftKey || e.repeat) return;
    if (e.target.isContentEditable || e.target.closest('input,select,textarea,[role="textbox"]')) return;
    if (e.key === 'Escape') {
      if (!deck.hidden && sheet.hidden && player.state().phase === 'playing') toggle();
      else back();
      e.preventDefault();
    } else if (e.code === 'Space' && sheet.hidden && e.target === deck && !deck.hidden) {
      e.preventDefault();
      toggle();
    }
  });
  const problem = $('problem');
  try {
    if (!globalThis.RetroCarts || !globalThis.RetroLibrary || !globalThis.RetroPlayer || !globalThis.RetroArcadePlayer ||
        !globalThis.RetroEngines?.inspect('gba')?.available) {
      throw new Error(T("게임 엔진을 준비할 수 없습니다. VuvoRetro Engine을 다시 설치해 주세요."));
    }
    const route = () => { if (player) phase(player.state()); };
    const consoles = RetroPlayer.create({root:deck,canvas:$('screen'),onMsxFrame:(...args)=>hint?.watch(...args),onChange:route,onWarning:toast});
    const arcade = RetroArcadePlayer.create({root:deck,host:$('display'),onChange:route,onWarning:toast});
    const psp = RetroPspNative.create({root:deck,host:$('display'),stick:$('stick'),onChange:route,onWarning:toast,onMenu:menu});
    const all = [consoles,arcade,psp];
    const busy = p => !['library','closed'].includes(p.state().phase);
    let last = consoles;
    const now = () => all.find(busy) ?? last;
    player = Object.freeze({
      async start(entry,options) {
        const next = entry?.arcade ? arcade : entry?.psp ? psp : consoles;
        for (const other of all) if (other !== next && busy(other)) await other.close();
        last = next;
        return next.start(entry,options);
      },
      row:() => now().row?.(),options:() => now().options?.() ?? [],
      mark:async spare => now().mark(spare),recall:async copy => now().recall(copy),marks:() => now().marks?.(),
      save:(...a) => now().save(...a),reset:list => now().reset(list),pause:() => now().pause(),settle:() => now().settle(),resume:() => now().resume(),
      close:options => now().close(options),cancel:() => { for (const p of all) p.cancel(); },state:() => now().state(),
      effect:v => { for (const p of all) p.effect(v); },mute:v => { for (const p of all) p.mute(v); },
      speed:v => { for (const p of all) p.speed(v); },
      unlockAudio:() => Promise.all(all.map(p => p.unlockAudio())).then(r => r.every(Boolean))});
    marks = VuvoMarks.create({player,say:offer});
    window.VuvoRetroPlay = Object.freeze({back,background,foreground});
    problem.hidden = true;
    open();
  } catch (e) {
    problem.textContent = T("준비할 수 없습니다. {0}", [e.message]);
  }
})();
