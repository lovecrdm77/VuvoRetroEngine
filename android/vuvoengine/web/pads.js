// Android host for the shared bindings editor. Device snapshots are event-driven.
(() => {
 'use strict';
 let attached=[],keyboard=false,system='',handler=()=>{},show='auto',using=false,previous=[],preferred=[],keys=[0,0],tap=[0,0],held=[0,0],sticks=[],reserved=[false,false],muted=false;
 const db='vuvo.android.ports.v1',view='vuvo.pad.visibility.v1';
 try{preferred=JSON.parse(localStorage.getItem(db))||[];show=localStorage.getItem(view)||show}catch{}
 const readLang=()=>globalThis.VuvoI18n?.lang||'en';
 const T=(s,args=[])=>{
   const t=catalog[s]?.[readLang()]||globalThis.T?.(s,args)||s;
   return t.replace(/\{(\d+)(?::([^|}]+)\|([^}]+))?\}/g,(_,i,a,b)=>a?(+args[i]===1?a:b):args[i]??'')
 };
 const computerEsc=s=>['msx','apple2','dos'].includes(s);
 const el=(tag,text='',cls='')=>{const e=document.createElement(tag);e.className=cls;e.textContent=text;return e};
 const btn=(name,fn,c)=>{const b=el('button',name,c);b.type='button';b.onclick=fn;return b};
 const note=text=>handler('note',text);
 const text=(i)=>[
  ['화면 패드','Screen controls','画面パッド','Controles táctiles','Controles na tela','Commandes tactiles','Bildschirmtasten','屏幕手柄'],
  ['항상 보이기','Always show','常に表示','Mostrar siempre','Mostrar sempre','Toujours afficher','Immer anzeigen','始终显示'],
  ['항상 숨기기','Always hide','常に隠す','Ocultar siempre','Ocultar sempre','Toujours masquer','Immer ausblenden','始终隐藏']
 ][i][['ko','en','ja','es','pt','fr','de','zh'].indexOf(readLang())]||'';
 function visibility(){
   document.documentElement.classList.toggle('hideWings',show==='hide'||show==='auto'&&using)
 }
 function switcher(){
   const line=el('label',text(0),'padVisibility'),sel=el('select');
   for(const [i,k] of ['auto','show','hide'].entries())sel.add(new Option(i?text(i):T('자동'),k,false,k===show));
   sel.onchange=()=>{show=sel.value;try{localStorage.setItem(view,show)}catch{}visibility()};
   line.append(sel);return line
 }
 addEventListener('pointerdown',()=>{using=false;visibility()},{passive:true,capture:true});
 visibility();
 function stable(rows,devs){
   const result=[null,null],used=new Set();
   function assign(p,d){if(d&&!used.has(d.id)){result[p]=d;used.add(d.id)}}
   for(const p of [0,1])if(rows[p].id)assign(p,devs.find(d=>d.id===rows[p].id));
   for(const p of [0,1])if(!rows[p].id)assign(p,devs.find(d=>d.id===preferred[p]));
   for(const p of [0,1])if(!rows[p].id&&!result[p])assign(p,devs.find(d=>!used.has(d.id)));
   if(!rows.some(r=>r.id)&&result.some((d,p)=>d&&d.id!==preferred[p])){
     preferred=result.map((d,p)=>d?.id||preferred[p]||'');
     try{localStorage.setItem(db,JSON.stringify(preferred))}catch{}
   }
   return result
 }

 const catalog={"저장 실패":{"en":"Save failed","ja":"保存失敗","es":"Error al guardar","pt":"Falha ao salvar","fr":"Échec de l’enregistrement","de":"Speichern fehlgeschlagen","zh":"保存失败"},"기종":{"en":"Systems","ja":"機種","es":"Sistemas","pt":"Sistemas","fr":"Systèmes","de":"Systeme","zh":"机型"},"항상 보이기":{"en":"Always show","ja":"常に表示","es":"Mostrar siempre","pt":"Mostrar sempre","fr":"Toujours afficher","de":"Immer anzeigen","zh":"始终显示"},"키보드 입력":{"en":"Keyboard input","ja":"キーボード入力","es":"Teclado","pt":"Teclado","fr":"Clavier","de":"Tastatur","zh":"键盘输入"},"조이스틱 연결이 끊겼습니다.":{"en":"Controller disconnected.","ja":"コントローラーが切断されました。","es":"Mando desconectado.","pt":"Controle desconectado.","fr":"Manette déconnectée.","de":"Controller getrennt.","zh":"控制器已断开。"},"설정":{"en":"Settings","ja":"設定","es":"Ajustes","pt":"Configurações","fr":"Réglages","de":"Einstellungen","zh":"设置"},"조작":{"en":"Controls","ja":"操作","es":"Controles","pt":"Controles","fr":"Commandes","de":"Steuerung","zh":"操作"},"조이스틱 {0}":{"en":"Joystick {0}","ja":"ジョイスティック {0}","es":"Joystick {0}","pt":"Joystick {0}","fr":"Joystick {0}","de":"Joystick {0}","zh":"摇杆 {0}"},"키보드":{"en":"Keyboard","ja":"キーボード","es":"Teclado","pt":"Teclado","fr":"Clavier","de":"Tastatur","zh":"键盘"},"전체 기본":{"en":"All systems","ja":"全機種共通","es":"Todos los sistemas","pt":"Todos os sistemas","fr":"Toutes les consoles","de":"Alle Systeme","zh":"所有机型"},"이 게임만":{"en":"This game","ja":"このゲームのみ","es":"Solo este juego","pt":"Só este jogo","fr":"Ce jeu uniquement","de":"Nur dieses Spiel","zh":"仅此游戏"},"기본값":{"en":"Default","ja":"初期値","es":"Predeterminado","pt":"Padrão","fr":"Par défaut","de":"Standard","zh":"默认值"},"전체 초기화":{"en":"Reset all","ja":"すべてリセット","es":"Restablecer todo","pt":"Redefinir tudo","fr":"Tout réinitialiser","de":"Alle zurücksetzen","zh":"全部重置"},"지우기":{"en":"Clear","ja":"消去","es":"Borrar","pt":"Limpar","fr":"Effacer","de":"Löschen","zh":"清除"},"데드존":{"en":"Dead zone","ja":"デッドゾーン","es":"Zona muerta","pt":"Zona morta","fr":"Zone morte","de":"Totzone","zh":"死区"},"자동":{"en":"Auto","ja":"自動","es":"Automático","pt":"Automático","fr":"Auto","de":"Automatisch","zh":"自动"},"연결 안 됨":{"en":"Not connected","ja":"未接続","es":"Sin conexión","pt":"Desconectado","fr":"Non connecté","de":"Nicht verbunden","zh":"未连接"},"입력을 기다리는 중":{"en":"Waiting for input","ja":"入力待ち","es":"Esperando entrada","pt":"Aguardando entrada","fr":"Saisie en attente","de":"Eingabe erwartet","zh":"等待输入"},"앱에서 쓰는 키입니다.":{"en":"Reserved shortcut.","ja":"アプリ用のキーです。","es":"Tecla reservada.","pt":"Tecla reservada.","fr":"Touche réservée.","de":"Reservierte Taste.","zh":"应用保留键。"},"{0}에 사용 중입니다. 옮길까요?":{"en":"Used by {0}. Move it?","ja":"{0} で使用中です。移動しますか？","es":"En uso por {0}. ¿Mover?","pt":"Em uso por {0}. Mover?","fr":"Utilisé par {0}. Déplacer ?","de":"Von {0} verwendet. Verschieben?","zh":"{0} 正在使用。移动吗？"},"옮기기":{"en":"Move","ja":"移動","es":"Mover","pt":"Mover","fr":"Déplacer","de":"Verschieben","zh":"移动"},"축 {0}":{"en":"Axis {0}","ja":"軸 {0}","es":"Eje {0}","pt":"Eixo {0}","fr":"Axe {0}","de":"Achse {0}","zh":"轴 {0}"},"장치":{"en":"Device","ja":"デバイス","es":"Dispositivo","pt":"Dispositivo","fr":"Appareil","de":"Gerät","zh":"设备"},"단추 {0}":{"en":"Button {0}","ja":"ボタン {0}","es":"Botón {0}","pt":"Botão {0}","fr":"Bouton {0}","de":"Taste {0}","zh":"按钮 {0}"},"연결하려면 단추를 누르세요.":{"en":"Press a button to connect.","ja":"ボタンを押して接続してください。","es":"Pulsa un botón para conectar.","pt":"Pressione um botão para conectar.","fr":"Appuyez sur une touche pour connecter.","de":"Zum Verbinden Taste drücken.","zh":"按按钮连接。"},"동전":{"en":"Coin","ja":"コイン","es":"Moneda","pt":"Moeda","fr":"Pièce","de":"Münze","zh":"投币"},"시작":{"en":"Start","ja":"スタート","es":"Inicio","pt":"Iniciar","fr":"Démarrer","de":"Start","zh":"开始"},"선택":{"en":"Select","ja":"セレクト","es":"Seleccionar","pt":"Selecionar","fr":"Sélectionner","de":"Auswahl","zh":"选择"},"무선":{"en":"Wireless","ja":"ワイヤレス","es":"Inalámbrico","pt":"Sem fio","fr":"Sans fil","de":"Kabellos","zh":"无线"},"연결 방식 미상":{"en":"Connection unknown","ja":"接続方式不明","es":"Conexión desconocida","pt":"Conexão desconhecida","fr":"Connexion inconnue","de":"Verbindung unbekannt","zh":"连接方式未知"},"PS3 패드는 Windows 호환 드라이버가 필요할 수 있습니다.":{"en":"PS3 controllers may require a compatible Windows driver.","ja":"PS3パッドにはWindows対応ドライバーが必要な場合があります。","es":"Los mandos PS3 pueden requerir un controlador compatible con Windows.","pt":"Controles PS3 podem exigir um driver compatível com Windows.","fr":"Les manettes PS3 peuvent nécessiter un pilote Windows compatible.","de":"PS3-Controller benötigen ggf. einen kompatiblen Windows-Treiber.","zh":"PS3 手柄可能需要兼容的 Windows 驱动程序。"}};
// Resolve user choices once on game entry and after editing, never from the library idle loop.
const controls=(()=>{
 const names='B Y Select Start Up Down Left Right A X L R L2 R2 L3 R3'.split(' ');
 const systems='arcade gba gb gbc nes snes md sms gg pce nds psx psp msx apple2 dos'.split(' ');
 const symbols=['↑','↓','←','→'];
 const keyCodes={ArrowLeft:37,ArrowUp:38,ArrowRight:39,ArrowDown:40,ShiftLeft:160,ShiftRight:161,ControlLeft:162,ControlRight:163,AltLeft:164,AltRight:165,Space:32,Enter:13,Backspace:8,Minus:189,Equal:187,Comma:188,Period:190,Slash:191,Semicolon:186,Quote:222,BracketLeft:219,BracketRight:221,Backslash:220,Backquote:192,Insert:45,Delete:46,Home:36,End:35,PageUp:33,PageDown:34};
 for(let i=0;i<26;i++)keyCodes['Key'+String.fromCharCode(65+i)]=65+i;
 for(let i=0;i<10;i++){keyCodes['Digit'+i]=48+i;keyCodes['Numpad'+i]=96+i}
 const display=Object.fromEntries(Object.entries(keyCodes).map(([k,v])=>[v,k.replace(/^(Key|Digit)/,'').replace('Control','Ctrl').replace(/(Shift|Ctrl|Alt)Left/,'$1').replace(/(Shift|Ctrl|Alt)Right/,'R $1')]));
 symbols.forEach((s,i)=>display[[38,40,37,39][i]]=s);
 const code=e=>keyCodes[e.code]||0;
 const label=k=>display[k]||'—';
 const padLabel=k=>!k?'—':k<=64?T('단추 {0}',[k]):k<=80?T('축 {0}',[1+((k-65)>>1)])+(k%2?'−':'+'):(k<=84?'POV ':'✥ ')+symbols[(k-81)%4];
 const familyOf=name=>/DualSense|DualShock|PlayStation|PS[345](?: |$)|Wireless Controller/i.test(name)?2:/Nintendo|Switch|Joy-?Con/i.test(name)?3:/Xbox|XInput/i.test(name)?1:0;
 function padName(d){
  const suffix=d.wire===1?'USB':d.wire===2?T('무선'):d.wire===3?'Bluetooth':T('연결 방식 미상');
  return (d.name||T('조이스틱 {0}',[1]))+' · '+suffix
 }
 function buttonName(k,d){
  if(!d?.standard)return padLabel(k);
  const family=d.family||familyOf(d.name);
  const names=family===2?['×','○','□','△','L1','R1','L2','R2','Share','Options','L3','R3']:
    family===3?['B','A','Y','X','L','R','ZL','ZR','−','+','L3','R3']:
    ['A','B','X','Y','LB','RB','LT','RT','View','Menu','LS','RS'];
  return k>=1&&k<=12?names[k-1]:k>=13&&k<=16?symbols[k-13]:padLabel(k)
 }
 const db='vuvo.bindings.v1';
 const native=()=>false;
 let prefs={},game='',system='',pads=[],current,dialog,finish,frame=0,nativeBusy=false,changed,prevIds='',activeSlots=['',''];
 const available=(s,p)=>{
  if(s==='psp')return [4,5,6,7,2,3,0,8,1,9,10,11];
  if(s==='arcade')return [4,5,6,7,2,3,8,0,9,1,...(p?[]:[10,11])];
  let input;try{input=RetroEngines.inspect(s)?.features.input}catch{}
  return [4,5,6,7,2,3,0,8,1,9,10,11,12,13,14,15].filter(i=>!s||i>=4&&i<=7||s==='psx'||!input||input.includes(names[i]))
 };
 function title(s,i){
  if(i>=4&&i<=7)return symbols[i-4];
  if(i===2)return s==='arcade'?T('동전'):T('선택');
  if(i===3)return T('시작');
  if(s==='arcade')return String([8,0,9,1,10,11].indexOf(i)+1);
  const variants={psx:['×','□',,,,,,,'○','△','L1','R1'],psp:['×','□',,,,,,,'○','△'],md:['B','Y',,,,,,,'A','X','Z','C'],sms:['2',,,,,,,,'1'],gg:['2',,,,,,,,'1'],pce:['II',,,,,,,,'I'],apple2:['2','↵',,,,,,,'1','Esc'],dos:['Ctrl','Shift',,,,,,,'Alt','Space','2','3','1','4']};
  return variants[s]?.[i]||names[i]
 }
 function load(){try{prefs=JSON.parse(localStorage.getItem(db))||{}}catch{prefs={}}}
 function resolved(s,g){
  const layers=[prefs.all,s&&prefs['s:'+s],g&&prefs['g:'+s+':'+g]].filter(Boolean);
  return [0,1].map(p=>{
   const k=s==='arcade'?(p?[83,87,54,50,82,70,68,71,65,81,0,0,0,0,0,0]:[164,160,53,49,38,40,37,39,162,32,90,88,0,0,0,0]):p?Array(16).fill(0):[90,65,160,13,38,40,37,39,88,83,67,86,81,87,69,82];
   const row={id:'',dz:24,k,b:[1,3,9,10,85,86,87,88,2,4,5,6,7,8,11,12],axes:[0,1,2,3]};
   for(const l of layers){
    const v=l[p];if(!v)continue;
    for(const field of ['id','dz'])if(Object.hasOwn(v,field))row[field]=v[field];
    for(const field of ['k','b','axes'])Object.assign(row[field],v[field])
   }
   return row
  })
 }
 function packed(){
  current=resolved(system,game);
  return current.flatMap(r=>[r.id||0,r.dz,...r.k,...r.b,...r.axes]).join(' ')
 }
 function prepare(s,id){load();game=id?String(id):'';system=s;activeSlots=['',''];prevIds='';return packed()}
 function readWeb(){return attached}
 function down(dev,b,dz){
  if(!dev||!b)return false;
  if(b<=64)return dev.bits.has(b);
  if(b<=80)return (dev.axes[(b-65)>>1]||0)*(b%2?-1:1)>dz;
  const dir=(b-81)%4,d=Math.abs(dev.hat-[1,5,7,3][dir]);
  if(dev.hat&&(d<=1||d===7))return true;
  if(b<85)return false;
  const v=dev.axes[dir<2?1:0]*(dir%2?1:-1);
  return dev.standard&&dev.bits.has(13+dir)||v>dz&&v*5>=Math.abs(dev.axes[dir<2?0:1])*2
 }
 const slots=stable;
 const badge=i=>(i===2?T('동전'):T('시작'))+' '+label(current[0].k[i]);
 const helpText=(p=0)=>available(system,p).map(i=>title(system,i)+' '+label(current[p].k[i])).join('  ·  ');
 function find(e){
  let k=code(e);if(!k)return null;
  for(let p=0;p<2;p++)for(const i of available(system,p)){
   const v=current[p].k[i];
   if(v===k||system==='arcade'&&[2,3].includes(i)&&k>=96&&k<=105&&v===k-48)return [p,i]
  }
  return null
 }
 let redraw,instant;
 function open(inGame=false,after){
  if(finish)return;
  pads=readWeb();load();
  let s=inGame?system:'arcade',scope=inGame&&game?'game':'system',tab=1,p=0,waiting=-1,before=new Set(),held=new Set(),currentRows=[],list=[],showing='',armed=false,confirm=false;
  const token=new AbortController(),signal=token.signal;
  dialog=el('dialog','','pcPreferences');
  dialog.id='pcPreferences';
  const nav=el('aside'),body=el('section'),top=el('header'),tabs=el('div','','prefTabs'),options=el('div','','prefOptions'),grid=el('div','','prefGrid'),notice=el('div','','prefNotice');
  const key=()=>scope==='all'?'all':scope==='system'?'s:'+s:'g:'+s+':'+game;
  const field=()=>tab?'b':'k';
  const getRows=()=>resolved(scope==='all'?'':s,scope==='game'?game:'');
  const profile=i=>((prefs[key()]??={})[i]??={});
  const save=()=>{try{localStorage.setItem(db,JSON.stringify(prefs));return true}catch{note(T('저장 실패'));return false}};
  const pick=(arr,v,fn,title)=>{
   const sel=el('select');sel.setAttribute('aria-label',title);
   for(const [id,name] of arr)sel.add(new Option(name,id,false,String(id)===String(v)));
   sel.onchange=()=>fn(sel.value);return sel
  };
  finish=(skip=false)=>{
   if(!finish)return;
   if(native())native().postMessage('pad:stop');redraw=instant=null;finish=null;cancelAnimationFrame(frame);token.abort();nativeBusy=false;dialog.close();dialog.remove();dialog=null;
   if(inGame)packed();if(!skip)after?.()
  };
  const done=btn(T('닫기'),()=>finish(),'prefDone');
  nav.append(el('h2',T('설정')),btn('✥  '+T('조작'),()=>render(),'prefActive'));
  const hint=el('p','Select + Start · '+T('일시정지')+'　 Select + R · '+T('저장')+'　 Select + L · '+T('나가기'),'prefHint');
  if(s==='psx')hint.textContent+='　L3 + R3 · DualShock';body.append(top,tabs,hint,options,notice,grid);
  dialog.append(nav,body);document.body.append(dialog);dialog.showModal();
  function cancel(){
   waiting=-1;confirm=false;notice.replaceChildren();for(const row of list)row.bind.classList.remove('waiting')
  }
  function choose(i,value,force=false){
   const f=field(),conflicts=[];
   if(value){
    for(const j of tab?[p]:[0,1]){
     for(const idx of available(scope==='all'?'':s,j)){
      if(i===idx&&p===j)continue;
      const other=currentRows[j][f][idx];
      if(value===other||!tab&&s==='arcade'&&[2,3].includes(idx)&&other>=48&&other<=57&&value===other+48)conflicts.push([j,idx])
     }
    }
   }
   if(conflicts.length&&!force){
    cancel();confirm=true;
    const names=conflicts.map(([player,id])=>(player+1)+'P '+title(s,id)).join(' · ');
    notice.append(el('span',T('{0}에 사용 중입니다. 옮길까요?',[names])),btn(T('옮기기'),()=>choose(i,value,true)),btn(T('취소'),cancel));return
   }
   for(const [player,id] of conflicts)(profile(player)[f]??={})[id]=0;
   const dest=profile(p)[f]??={};
   if(value==null)delete dest[i];else dest[i]=value;
   save();render()
  }
  function render(){
   if(!keyboard&&!tab){tab=1;p=0}cancel();currentRows=getRows();list=[];
   const active=scope==='all'?'':s,r=currentRows[p];
   const rows=available(active,p);
   const choices=[['all',T('전체 기본')],['system',T('기종')]];
   if(inGame&&game)choices.push(['game',T('이 게임만')]);
   top.replaceChildren(pick(choices,scope,v=>{scope=v;render()},T('설정')));
   if(active){
    const sel=pick(systems.map(n=>[n,({psx:'PS1',apple2:'Apple II'})[n]||n.toUpperCase()]),s,v=>{s=v;render()},T('기종'));
    sel.disabled=inGame;top.append(sel)
   }
   top.append(done);
   tabs.replaceChildren(...[T('키보드'),T('조이스틱 {0}',[1]),T('조이스틱 {0}',[2])].map((name,i)=>{
    const b=btn(name,()=>{if(tab&&!i&&native())native().postMessage('pad:stop');tab=i;p=i===2?1:0;render()});b.setAttribute('aria-pressed',String(tab===i));return b
   }));
   if(!keyboard)tabs.firstElementChild.remove();
   options.replaceChildren();grid.replaceChildren();
   if(!tab&&computerEsc(active)){grid.append(el('p',T('키보드 입력')));return}
   if(!tab)options.append(pick([[0,'1P'],[1,'2P']],p,v=>{p=+v;render()},T('키보드')));
   else{
    const choices=[['',T('자동')],...pads.map((d,i)=>[d.id,(i+1)+' · '+padName(d)])];
    if(r.id&&!pads.some(d=>d.id===r.id))choices.push([r.id,T('연결 안 됨')]);
    const sel=pick(choices,r.id,id=>{
     if(id&&currentRows[1-p].id===id)profile(1-p).id='';
     profile(p).id=id;activeSlots=['',''];save();render()
    },T('장치'));sel.className='prefDevice';
    const range=el('input'),txt=el('span',T('데드존')+' '+r.dz+'%');
    range.type='range';range.min=5;range.max=75;range.step=1;range.value=r.dz;range.setAttribute('aria-label',T('데드존'));
    range.oninput=()=>{r.dz=profile(p).dz=+range.value;txt.textContent=T('데드존')+' '+range.value+'%';save()};
    options.append(sel,txt,range);
    const device=slots(currentRows,pads)[p];notice.textContent=(p+1)+'P · '+(device?padName(device):T('연결하려면 단추를 누르세요.'));if(native()&&(!device||/PS3|PLAYSTATION.3/i.test(device.name)))notice.textContent+=' '+T('PS3 패드는 Windows 호환 드라이버가 필요할 수 있습니다.');
    if(['psx','psp',''].includes(active)){
     for(const [i,name] of ['L↔','L↕','R↔','R↕'].entries()){
      const axis=pick(Array.from({length:8},(_,j)=>[j,name+' · '+(j+1)]),r.axes[i],v=>{(profile(p).axes??={})[i]=+v;save();render()},name);
      grid.append(axis)
     }
    }
   }
   options.append(btn(T('전체 초기화'),()=>{delete (prefs[key()]||{})[p]?.[field()];if(tab){for(const k of ['axes','id','dz'])delete profile(p)[k]}save();render()}));
   for(const i of rows){
    const row=el('div','','prefRow'),name=el('b',title(active,i)),v=r[field()][i];
    const assign=btn(tab?buttonName(v,slots(currentRows,pads)[p]):label(v),()=>{
     cancel();waiting=i;before.clear();armed=false;
     instant?.();assign.classList.add('waiting');notice.textContent=T('입력을 기다리는 중')+' · Esc'
    },'prefBind');
    const clear=btn('×',()=>choose(i,0)),reset=btn('↺',()=>choose(i,null));
    for(const [b,desc] of [[clear,T('지우기')],[reset,T('기본값')]]){
     b.title=desc;b.setAttribute('aria-label',desc+' '+name.textContent)
    }
    row.append(name,assign,clear,reset);grid.append(row);list.push({i,row,bind:assign})
   }
  }
  function bindKeyboard(e){
   const k=code(e),isDown=e.type==='keydown';
   if(isDown)held.add(k);else held.delete(k);
   if(e.code==='Escape'){
    e.preventDefault();e.stopImmediatePropagation();
    if(isDown&&!e.repeat){if(waiting>=0||confirm){cancel();render()}else finish()}
    return
   }
   if(waiting>=0&&!tab){
    e.preventDefault();e.stopImmediatePropagation();if(!isDown||e.repeat)return;
    if(!k||e.metaKey||k===80){notice.textContent=T('앱에서 쓰는 키입니다.');return}
    choose(waiting,k);return
   }
   if(/^F\d+$/.test(e.code)){e.preventDefault();e.stopImmediatePropagation()}
  }
  for(const t of ['keydown','keyup'])window.addEventListener(t,bindKeyboard,{capture:true,signal});
  window.addEventListener('blur',()=>held.clear(),{signal});
  dialog.oncancel=e=>{e.preventDefault();if(waiting>=0)render();else finish()};
  function tick(){
   if(!finish)return;
   let device;
   if(tab){
    if(native()){
     if(!nativeBusy){nativeBusy=true;native().postMessage('pad:poll')}
    }else pads=readWeb();
    const ids=pads.map(d=>d.id+'-'+d.wire).join(',');
    if(showing!==ids){showing=ids;render()}
    device=slots(currentRows,pads)[p];
    if(waiting>=0&&device){
     const values=new Set(device.bits);
     for(let j=81;j<=84;j++)if(down(device,j,.65))values.add(j);
     for(let j=65;j<=80;j++)if(down(device,j,.65))values.add(j);
     if(armed)for(const v of values)if(!before.has(v)){choose(waiting,v);break}
     armed=true;before=values
    }
   }
   for(const {row,i} of list){
    const r=currentRows[p],on=tab?down(device,r.b[i],r.dz/100):held.has(r.k[i])&&!!r.k[i];
    row.classList.toggle('lit',on)
   }
   frame=requestAnimationFrame(tick)
  }
  redraw=render;instant=()=>{cancelAnimationFrame(frame);tick()};render();tick()
 }
 return {available,title,label,open,prepare,close(){if(!finish)return false;finish();return true},refresh(){redraw?.()},refreshInput(){instant?.()},find,badge,helpText,names,slots,down,get sets(){return current},get editing(){return !!finish}}
})();


 const bits=[2,2048,4,8,64,128,32,16,1,1024,512,256,4096,8192,16384,32768];
 const idle=()=>{keys=[0,0];tap=[0,0];held=[0,0];sticks=[];previous=[];reserved=[false,false]};
 function device([id,name,family,num,a]){
   const bits=new Set(),axes=a.map(x=>x/32767),v=Number(num);
   for(let i=0;i<35;i++)if(Math.floor(v/2**i)%2)bits.add(i<19?i+1:i-18);
   for(let i=0;i<2;i++)if(axes[4+i]>.45)bits.add(7+i);
   const x=Math.sign(a[6]),y=Math.sign(a[7]);
   const hat=x||y?1+(Math.round(Math.atan2(x,-y)*4/Math.PI)+8)%8:0;
   return {id,name,family,bits,axes,hat,standard:true,wire:0}
 }
 function update([action,hasKeyboard,data,delay]){
   const changed=keyboard!==hasKeyboard;
   keyboard=hasKeyboard;attached=data.map(device);
   if(changed){keys=[0,0];controls.refresh()}
   if(action==='lost'||action==='stop'){
     idle();muted=attached.some(d=>d.bits.size||d.hat);using=false;visibility();
     if(action==='lost')handler('lost',T('조이스틱 연결이 끊겼습니다.'));
     return
   }
   if(action!=='input'||!system)return;
   const rows=controls.sets,devices=stable(rows,attached);
   if(controls.editing){controls.refreshInput();muted=true;return}
   if(muted){
     if(devices.some(d=>d&&(d.bits.size||d.hat||d.axes.slice(0,6).some(x=>Math.abs(x)>.35))))return;
     muted=false;idle();return
   }
   let command='';
   for(let p=0;p<2;p++){
     const d=devices[p],r=rows[p],dz=r.dz/100;
     let mask=0;
     const axes=[0,0,0,0,0,0];
     if(d){
       for(let i=0;i<16;i++){
         if(controls.down(d,r.b[i],dz)){
           if((system==='psp'||system==='psx')&&r.b[i]>=85&&r.b[i]<=88&&!d.hat&&!d.bits.has(13+r.b[i]-85))continue;
           mask|=bits[i]
         }
       }
       for(let i=0;i<6;i++){
         const x=d.axes[i<4?r.axes[i]:i]||0;
         axes[i]=Math.abs(x)<=dz?0:Math.sign(x)*(Math.abs(x)-dz)/(1-dz)
       }
       if(!['psx','psp'].includes(system)){
         for(let i=0;i<4;i++)if(r.b[4+i]===85+i&&axes[i<2?3:2]*(i%2?1:-1)>.3)mask|=bits[4+i]
       }
     }
     sticks[p]=d?axes:null;
     if((mask&192)===192)mask&=~192;if((mask&48)===48)mask&=~48;
     // Select is deferred until release. A chord never reaches the emulated game.
     const before=previous[p]||0;previous[p]=mask;
     if(mask&4){
       const chord=mask&(8|256|512);
       if(!reserved[p]&&chord)command=chord&8?'pause':chord&256?'save':'exit';
       if(chord)reserved[p]=true;
       mask&=~4
     }else if(before&4&&!reserved[p])tap[p]|=4;
     if(reserved[p]){if(!(mask&(8|256|512))&&!(previous[p]&4))reserved[p]=false;mask=0;tap[p]=0}
     tap[p]|=mask&~held[p];held[p]=mask;
     if(d&&(mask||d.hat||d.bits.size||axes.some(x=>x!==0)))using=true;
   }
   visibility();
   if(command){tap=[0,0];handler(command)}
 }
 function mask(p=0){
   if(controls.editing||muted)return 0;
   const m=held[p]|tap[p]|keys[p];tap[p]=0;return m
 }
 function report(){
   if(!sticks[0]&&!sticks[1]&&!keys[1]&&!tap[1]&&!held[1])return null;
   const buffer=new ArrayBuffer(36),view=new DataView(buffer);
   view.setUint32(0,0x32444150,true);
   const m2=mask(1);
   view.setUint32(4,m2&16383,true);
   let flags=((held[0]|keys[0])>>14)<<2|(m2>>14)<<4;
   for(const p of [0,1])if(sticks[p]){
     flags|=1<<p;
     sticks[p].forEach((v,i)=>view.setInt16(12+12*p+2*i,Math.round(32767*v),true))
   }
   view.setUint32(8,flags,true);return new Uint8Array(buffer)
 }
 for(const t of ['keydown','keyup'])addEventListener(t,e=>{
   if(!keyboard||!system||controls.editing||computerEsc(system)||e.isComposing||e.metaKey)return;
   if(e.type==='keydown'&&!document.getElementById('sheet')?.hidden)return;
   const hit=controls.find(e);
   if(hit){
     const [p,i]=hit;
     if(e.type==='keyup')keys[p]&=~bits[i];else keys[p]|=bits[i];
     e.preventDefault();e.stopImmediatePropagation()
   }
 },true);
 addEventListener('blur',idle);
 window.vuvoHardware=update;
 window.VuvoPads={
   init(s,g,fn){idle();handler=fn;system=s;controls.prepare(s,g);stable(controls.sets,attached)},
   mask,report,visibility:switcher,open(){idle();controls.open(true,()=>{idle();muted=attached.some(d=>d.bits.size)})},
   close:()=>controls.close(),get analog(){return sticks[0]||[0,0]},get editing(){return controls.editing},
   clear:idle,title:()=>T('조작'),get keyboard(){return keyboard&&!computerEsc(system)}
 };
})();