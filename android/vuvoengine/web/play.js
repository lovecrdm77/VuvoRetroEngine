// VuvoRetro Engine play page (GPL-3.0-or-later). The play area of the VuvoRetro web app, on its own:
// it opens the one game the VuvoRetro app handed over (vr/request.json, vr/file/N), runs it with the
// same players, buttons and save slots, and closes the screen when the player leaves.
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const deck = $('console'), sheet = $('sheet'), content = $('content'), notice = $('notice');
  const paths = {
    close:'M5 5l14 14M5 19L19 5',
    info:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 11v6M12 7v.5',
    play:'M6 3l14 9-14 9Z',pause:'M7 4h2v16H7ZM15 4h2v16h-2Z',back:'M11 5l-7 7 7 7M5 12h15',
    volume:'M3 9h4l5-5v16l-5-5H3ZM16 8q4 4 0 8M19 5q6 7 0 14',
    auto:'M13 2L5 13h6l-1 9 8-11h-6Z',
    mute:'M3 9h4l5-5v16l-5-5H3ZM16 9l6 6M22 9l-6 6',
    expand:'M3 9V3h6M15 3h6v6M21 15v6h-6M9 21H3v-6',
    shrink:'M9 3v6H3M15 3v6h6M15 21v-6h6M9 21v-6H3',
    menu:'M3 7h7m4 0h7M3 17h3m4 0h11M10 4h4v6h-4ZM6 14h4v6H6Z',
    save:'M4 3h13l4 4v14H4ZM8 3v6h8V3M8 21v-7h9v7'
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
  function toast(message) {
    clearTimeout(timer);
    notice.textContent = message;
    notice.hidden = false;
    timer = setTimeout(() => { notice.hidden = true; },5500);
  }
  function show(title,...children) {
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
    if (sheet.hidden) return;
    if (sheet.close) sheet.close(); else sheet.removeAttribute('open');
    sheet.hidden = true;
    document.body.classList.remove('native','modal');
    document.body.append(notice);
    content.replaceChildren();
    deck.removeAttribute('inert');
    if (!deck.hidden) deck.focus({preventScroll:true});
  }
  let task, player, leaving, current, muted = false, effect = 'pixel', audioBlocked = false;
  function confirmAction(title,message,label,action,danger = false) {
    const choices = node('div',null,'choices');
    choices.append(button(T("취소"),dismiss,'secondary'),button(label,action,danger ? 'danger' : 'primary'));
    show(title,node('p',message),choices);
  }
  function cancelJob() {
    if (!task) return;
    if (task.locked) { toast(T("저장이 끝날 때까지 기다려 주세요.")); return; }
    const old = task;
    task = null;
    old.controller.abort();
    player?.cancel();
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
      if (quiet) launchDone();
      if (e.name === 'AbortError') return dismiss();
      if (retry) retry(e);
      else show(T("완료하지 못했습니다"),node('p',e.message),button(T("닫기"),dismiss,'secondary'));
    }
  }
  const dateOf = t => new Date(t).toLocaleString(globalThis.VuvoI18n?.locale,{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'});
  let request = {};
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
    $('stick').hidden = system !== 'psp';
    deck.dataset.system = system;
    deck.dataset.buttons = String(count);
    deck.classList.toggle('arcade',arcade);
    deck.classList.toggle('compact',!input.includes('L'));
    deck.classList.toggle('diamond',input.includes('X'));
    deck.classList.toggle('sega',system === 'sms' || system === 'gg');
    guide.replaceChildren();
    for (const el of deck.querySelectorAll('[data-key]')) {
      const name = el.dataset.key;
      el.hidden = !input.includes(name);
      if (el.hidden) continue;
      el.textContent = arcade ? labels[name] : labels[name].toUpperCase();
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
  function showPlaying(g) {
    const title = (g.system === 'arcade' ? T("아케이드") : g.system.toUpperCase())+' · '+titleOf(g);
    $('screen').setAttribute('aria-label',T("{0} 게임 화면", [title]));
    const board = $('display').querySelector('.arcade-screen');
    if (board) { board.setAttribute('role','img'); board.setAttribute('aria-label',T("{0} 게임 화면", [title])); }
    $('playing').title = $('playing').textContent = title;
    $('playing').setAttribute('aria-label',title);
  }
  function phase(s) {
    if (s.phase === 'loading' || s.phase === 'closing') return;
    const playing = s.phase === 'playing';
    const visible = playing || s.phase === 'paused';
    deck.hidden = !visible;
    document.body.classList.toggle('inGame',visible);
    if (visible) controls(s.system);
    $('stopped').hidden = playing;
    icon($('pause'),playing ? 'pause' : 'play',playing ? T("일시정지") : T("계속하기"));
    if (visible) showPlaying(s);
  }

  // The handed-over files, as File objects (names as the VuvoRetro app gave them).
  async function handedFiles(signal) {
    const res = await fetch('../vr/request.json',{signal,cache:'no-store'});
    if (!res.ok) throw new Error(T("VuvoRetro 앱에서 받은 게임 정보가 없습니다."));
    request = await res.json();
    if (request.system === 'psp' && RetroPspNative.here) return [];
    if (request.version !== 1 || !Array.isArray(request.files) || !request.files.length && !request.builtin) throw new Error(T("지원하지 않는 실행 요청입니다."));
    const files = [];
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
    if (!muted) enableAudio();
    work(T("게임 열기"),async io => {
      files ??= await handedFiles(io.signal);
      launchInfo();
      const entry = await entryOf(files,io);
      const game = await player.start(entry,{...io,confirm:true,...options});
      return {...game,entry};
    },item => {
      current = item;
      phase(player.state());
      dismiss();
      launchDone();
      if (item.notice) toast(item.notice);
      else if (item.entry?.arcade && !item.canSave) toast(T("이 기판은 상태 저장을 지원하지 않습니다. 닫으면 진행이 남지 않습니다."));
      else if (audioBlocked && !muted) toast(T("소리가 들리지 않으면 게임 화면을 한 번 눌러 주세요."));
    },e => {
      if (e.code === 'RESTORE' && !options.restart) {
        confirmAction(T("이어하기 실패"),T("{0} · 기존 저장본은 그대로 두고 처음부터 시작할까요? 새 진행은 수동으로 저장하세요.", [titleOf(current)]),
          T("처음부터"),() => open({restart:true}));
      } else {
        show(T("게임을 열지 못했습니다"),node('p',e.message),
          button(T("다시 시도"),() => open(options),'primary'),button(T("닫기"),quit,'secondary'));
      }
    },false,launch.isConnected && !launch.classList.contains('gone'));
  }
  function menu() {
    if (task || leaving || !current) return;
    const g = current;
    work(T("저장 기록 확인"),async () => { await player.pause(); return g.system === 'psp' ? player.row() : RetroLibrary.get(g); },row => {
      const select = node('select');
      select.setAttribute('aria-label',T("화면 효과"));
      for (const [v,t] of [['pixel',T("픽셀")],['smooth',T("부드럽게")],['crt',T("CRT 주사선")]]) select.append(new Option(t,v));
      select.value = player.state().effect ?? effect;
      select.onchange = () => player.effect(effect = select.value);
      const title = titleOf(g);
      show(T("저장과 설정"),node('strong',title,'cut'),node('h3',T("화면 효과")),select,...machineSection(g),node('h3',T("터치 조작")),touchSection(),node('h3',T("저장 칸")));
      if (player.state().autoProtected) content.append(node('small',T("기존 이어하기 보호 중 · 수동 저장을 사용하세요.")));
      const why = player.state().saveWhy;
      if (why) content.append(node('p',why));
      for (const slot of why ? [] : RetroLibrary.slots) {
        const auto = slot === 'auto', name = auto ? T("이어하기") : T("{0}번", [slot]);
        const saved = row?.slots[slot];
        const line = node('div',null,'row'), label = node('div',null,'meta');
        label.append(node('strong',name),node('small',saved ? dateOf(saved.savedAt) : T("비어 있음")));
        line.append(label);
        if (!auto) line.append(button(T("저장"),() => confirmAction(T("{0} 저장", [name]),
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
      content.append(button(T("처음부터 다시 시작"),() =>
        confirmAction(T("처음부터 다시 시작"),T("{0} · 현재 진행을 멈추고 새로 시작할까요? 다음 자동 저장 때 이어하기가 교체됩니다.", [title]),
          T("다시 시작"),() => open({restart:true,replaceAuto:true}),true),'secondary'),
        button(T("엔진 정보와 고지"),about,'secondary','info'));
    });
  }
  // Settings only one system has, in the same sheet (2026-12-19). A system without any adds nothing.
  function machineSection(g) {
    const options = player.options?.() ?? [];
    if (!options.length) return [];
    const box = node('div',null,'touchSet');
    for (const o of options) {
      const row = node('label',null,'touchRow');
      const select = node('select');
      select.setAttribute('aria-label',o.label);
      for (const [v,text] of o.choices) select.append(new Option(text,v));
      select.value = o.value;
      select.onchange = () => o.set(select.value);
      row.append(node('span',o.label),select);
      box.append(row);
      if (o.note) box.append(node('small',o.note));
    }
    return [node('h3',T("{0} 설정", [g.system === 'arcade' ? T("아케이드") : g.system.toUpperCase()])),box];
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
    const vib = node('select');
    vib.setAttribute('aria-label',T("진동"));
    for (const [v,text] of [['off',T("끄기")],['light',T("약하게")],['strong',T("강하게")]]) vib.append(new Option(text,v));
    vib.value = t.get().vibrate;
    vib.onchange = () => t.set({vibrate:vib.value});
    const vibRow = node('label',null,'touchRow');
    vibRow.append(node('span',T("진동")),vib);
    const turbo = node('div',null,'touchTurbo');
    turbo.append(node('span',T("자동 발사")));
    for (const el of deck.querySelectorAll('.wing [data-key]')) {
      const key = el.dataset.key;
      if (el.hidden || !['A','B','X','Y','L','R'].includes(key)) continue;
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
      slider(T("버튼 크기"),'size',0.7,1.4,0.05,v => Math.round(v*100)+'%'),
      slider(T("진하기"),'opacity',0.2,1,0.05,v => Math.round(v*100)+'%'),
      slider(T("높이"),'lift',-60,160,5,v => (v > 0 ? '+' : '')+v),
      slider(T("안쪽으로"),'inset',0,120,5,v => String(v)),
      vibRow,turbo,
      button(T("기본값으로"),() => { t.set(null); dismiss(); toast(T("터치 조작을 기본값으로 되돌렸습니다.")); },'secondary'));
    return box;
  }
  function about() {
    const docs = [['VuvoRetro Engine',T("VuvoRetro Engine은 GNU General Public License 3.0 이상으로 배포하는 자유 소프트웨어입니다. 소스와 빌드 방법: https://github.com/lovecrdm77/VuvoRetroEngine")]];
    if (globalThis.RetroSnesNotices) docs.push(['SNES · bsnes',globalThis.RetroSnesNotices]);
    if (globalThis.RetroNotices) docs.push([T("게임기 엔진 고지"),globalThis.RetroNotices]);
    if (globalThis.RetroNdsAssets?.notices) docs.push(['NDS · SkyEmu',RetroNdsAssets.notices]);
    if (RetroPspNative.here) docs.push(['PSP · PPSSPP',T("PSP 게임은 PPSSPP(https://www.ppsspp.org)로 실행합니다. Copyright (c) 2012- PPSSPP Project, GNU General Public License 2.0 이상. VuvoRetro Engine은 게임 화면에 자체 조작 화면을 얹었습니다.")]);
    if (globalThis.RetroArcadeNotices?.about) docs.push([T("아케이드 · MAME"),RetroArcadeNotices.about]);
    const boxes = docs.map(([t,text]) => { const d = node('details',null,'arcadeList'); d.append(node('summary',t),node('pre',text)); return d; });
    show(T("엔진 정보와 고지"),...boxes,button(T("닫기"),dismiss,'primary'));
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
    if (native?.close) native.close();
    else window.close();
  }
  function leave(confirmed = false) {
    if (leaving || task) return;
    if (deck.hidden) return quit();
    if (confirmed !== true && player.state().autoProtected) {
      player.pause().catch(e => toast(e.message));
      confirmAction(T("VuvoRetro로 돌아가기"),T("{0} · 기존 이어하기를 보호하고 있습니다. 수동으로 저장하지 않은 진행은 사라집니다.", [titleOf(current)]),
        T("나가기"),() => { dismiss(); leave(true); },true);
      return;
    }
    leaving = player.close().catch(e => toast(e.message)).finally(() => { leaving = null; quit(); });
  }
  function back() {
    if (task) { cancelJob(); return true; }
    if (!sheet.hidden) { dismiss(); return true; }
    if (leaving) return true;
    leave();
    return true;
  }
  function background() {
    if (task && !task.locked) cancelJob();
    if (leaving) return leaving;
    return player?.pause();
  }
  $('menu').onclick = menu;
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
  const page = document.documentElement;
  const full = () => document.fullscreenElement || document.webkitFullscreenElement;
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
  $('expand').onclick = async () => {
    try {
      if (full()) await (document.exitFullscreen || document.webkitExitFullscreen).call(document);
      else await (page.requestFullscreen || page.webkitRequestFullscreen).call(page);
    } catch { toast(T("전체 화면을 사용할 수 없습니다.")); }
    icon($('expand'),full() ? 'shrink' : 'expand',full() ? T("전체 화면 해제") : T("전체 화면"));
  };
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
    const consoles = RetroPlayer.create({root:deck,canvas:$('screen'),onChange:route,onWarning:toast});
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
      save:(...a) => now().save(...a),pause:() => now().pause(),resume:() => now().resume(),
      close:() => now().close(),cancel:() => { for (const p of all) p.cancel(); },state:() => now().state(),
      effect:v => { for (const p of all) p.effect(v); },mute:v => { for (const p of all) p.mute(v); },
      unlockAudio:() => Promise.all(all.map(p => p.unlockAudio())).then(r => r.every(Boolean))});
    window.VuvoRetroPlay = Object.freeze({back,background});
    problem.hidden = true;
    open();
  } catch (e) {
    problem.textContent = T("준비할 수 없습니다. {0}", [e.message]);
  }
})();
