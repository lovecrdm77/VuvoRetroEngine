// VuvoRetro Engine (GPL-3.0-or-later): games that are more than one cartridge file, as play.js and
// check.js hand them on. The page's entry holds only a short text that names the content, so the
// game's saves stay its own whatever the files are called.
// PlayStation: the discs stay in the player's folder; the app's core reads them there (NativeCores.java).
// MSX: cartridge or disks and the player's own system ROMs go to the core as one block (msx/parts.c);
// Apple II: the disks and the player's own system ROMs, the same way (apple2/files.cpp).
// DOS: the game's ZIP stays in the player's folder as with the PlayStation (dos/vuvo.cpp).
(() => {
  'use strict';
  const notes = /\.(cue|ccd|mds|m3u|toc|sbi|sub)$/i;
  const hex = b => Array.from(new Uint8Array(b),v => v.toString(16).padStart(2,'0')).join('');
  const sha = async b => hex(await crypto.subtle.digest('SHA-256',b));
  // files: the files handed over, in order. part('head' | 'tail',n): the first MiB or the last 256 KiB of file n (a Response).
  // The end of a ZIP lists everything in it with its checksum, so two versions of a DOS game never share their saves.
  async function entry(files,title,part,system = 'psx') {
    const dos = system === 'dos', n = dos ? 0 : files.findIndex(f => !notes.test(f.name));
    if (n < 0) throw Object.assign(new Error(T("PS1 게임의 디스크 파일이 없습니다. VuvoRetro에서 폴더를 다시 검사해 주세요.")),{reason:'header'});
    const ends = await Promise.all(['head','tail'].map(p => part(p,n)));
    if (ends.some(r => !r.ok)) throw Object.assign(new Error(T("게임 파일을 읽지 못했습니다. VuvoRetro에서 다시 열어 주세요.")),{reason:'unavailable'});
    const [head,tail] = await Promise.all(ends.map(async r => sha(await r.arrayBuffer())));
    const text = 'vuvoretro-'+system+'-1 '+files[n].size+' '+head+' '+tail;
    const sheets=files.filter(f=>/\.(cue|chd|pbp|ccd|mds|toc|cbn|exe)$/i.test(f.name));
    psNames=dos?[]:(sheets.length?sheets:files.filter(f=>/\.(bin|img|iso|mdf)$/i.test(f.name))).map(f=>f.name);
    if (dos) msxGame = {dos,music:RetroDosFiles.music(files.slice(1)),key:DOS_KEPT+(await sha(new TextEncoder().encode(text))).slice(0,32),title:title || RetroDosFiles.title(files[n].name)};
    return RetroCarts.disc(title || files[n].name,system,text);
  }

  // msx/media.h
  const ROLE = {game:1,disk:3,msx1:16,msx2:17,msx2p:18,sub2:19,sub2p:20,kanji:21,kanjidriver:22,music:23,fmpac:24,
    'disk-panasonic':25,'disk-philips':26,'disk-national':27,scc:28,audio:29,moon:30,gm2:31,dos2:32};
  const KEPT = 'vuvoretro-msx-', DOS_KEPT = 'vuvoretro-dos-';
  let msxGame = null, psNames=[];
  const bytesOf = async f => new Uint8Array(await f.arrayBuffer());
  // Only for boot selection. Don't infer that a raw boot sector, a DOS
  // program or a data disk needs the same cartridge layout as Disk BASIC.
  function basicBoot(b) {
    if (b.length < 512) return false;
    const v = new DataView(b.buffer,b.byteOffset,b.byteLength);
    if (v.getUint16(11,true) !== 512 || !b[16]) return false;
    const first = (v.getUint16(14,true)+b[16]*v.getUint16(22,true))*512;
    const end = first+32*v.getUint16(17,true);
    if (first < 512 || end > b.length) return false;
    for (let at=first;at<end && b[at];at+=32) {
      if (b[at]===0xe5 || b[at+11]&24 || !v.getUint32(at+28,true)) continue;
      if (String.fromCharCode(...b.subarray(at,at+11)).toUpperCase()==='AUTOEXECBAS') return true;
    }
    return false;
  }
  // files: the game first, then its other disks and the system ROMs, in any order.
  async function msx(files,request,io) {
    const M = globalThis.RetroMsxFiles, parts = [], system = {};
    for (let i = 0; i < files.length; i++) {
      let own = [files[i]];
      if (/\.zip$/i.test(files[i].name)) {
        const list = await RetroArchives.list(files[i],io);
        own = [];
        for (const m of M.members(list,i ? 0 : request.member | 0,files[i])) own.push(await RetroArchives.unpack(m,io));
      }
      for (const f of own) {
        const b = await bytesOf(f);
        let role = M.isDisk(f.name) ? null : await M.identify(b.subarray(0,M.HEAD),b.length,f.name,() => b);
        if (!i && (role === 'gm2' || role === 'dos2')) role = null;
        if (role === 'disk') role = M.driveOf(b);
        else if (!role && (!i || M.isDisk(f.name))) { parts.push({disk:M.isDisk(f.name),bytes:b,name:f.name}); continue; }
        if (ROLE[role]) system[role] ??= b;
      }
    }
    if (!parts.length) throw Object.assign(new Error(T("이 파일에서 게임을 찾지 못했습니다.")),{reason:'header'});
    const disk = parts[0].disk, games = parts.filter(p => p.disk === disk);
    if (disk && M.blankDisk(games[0].bytes))
      throw Object.assign(new Error(T("이 파일에서 게임을 찾지 못했습니다.")),{reason:'header'});
    if (disk && !Object.keys(system).some(k => k.startsWith('disk-')))
      throw Object.assign(new Error(T("MSX 디스크 게임에는 MSX 본체의 롬 파일(디스크 롬 포함)이 필요합니다. 갖고 계신 MSX 롬 파일을 게임 폴더에 함께 넣고 VuvoRetro에서 폴더를 다시 검사해 주세요.")),{reason:'rom'});
    let text = 'vuvoretro-msx-1';
    for (const p of games) text += ' '+(p.disk ? 'd' : 'r')+p.bytes.length+' '+await sha(p.bytes);
    const item = await RetroCarts.disc(request.title || files[0].name,'msx',text);
    msxGame = {generation:request.msxGeneration | 0,need:disk ? M.needOf(games[0].bytes).need : 0,basic:disk && games.length===1 && basicBoot(games[0].bytes),
      key:KEPT+(await sha(new TextEncoder().encode(text))).slice(0,32),disk,games,system};
    return item;
  }
  // apple2/media.h
  const APPLE = {disk:3,ii:16,plus:17,iie:19,enhanced:20,letters2:21,lettersE:23,drive:24,drive13:25}, APPLE_KEPT = 'vuvoretro-apple2-';
  async function apple2(files,request,io) {
    const A = globalThis.RetroAppleFiles, games = [], system = {};
    for (let i = 0; i < files.length; i++) {
      let own = [files[i]];
      if (/\.zip$/i.test(files[i].name)) {
        const list = await RetroArchives.list(files[i],io);
        own = [];
        for (const m of A.members(list,i ? 0 : request.member | 0,files[i])) own.push(await RetroArchives.unpack(m,io));
      }
      for (const f of own) {
        const b = await bytesOf(f), role = A.isDisk(f.name) ? null : A.part(b);
        if (role) system[role] ??= b;
        else if (A.isDisk(f.name)) games.push({disk:true,bytes:b,kind:A.kind(f.name),name:A.label(f.name,b)||f.name});
      }
    }
    if (!games.length) throw Object.assign(new Error(T("이 파일에서 게임을 찾지 못했습니다.")),{reason:'header'});
    if (!appleKinds({system}).length)
      throw Object.assign(new Error(T("애플2 게임에는 애플2 본체의 롬 파일(본체 롬, 글자 롬, 디스크 카드 롬)이 필요합니다. 갖고 계신 애플2 롬 파일을 게임 폴더에 함께 넣고 VuvoRetro에서 폴더를 다시 검사해 주세요.")),{reason:'rom'});
    let text = 'vuvoretro-apple2-1';
    for (const p of games) text += ' '+p.bytes.length+' '+await sha(p.bytes);
    const item = await RetroCarts.disc(request.title || files[0].name,'apple2',text);
    msxGame = {apple:true,key:APPLE_KEPT+(await sha(new TextEncoder().encode(text))).slice(0,32),disk:true,games,system};
    return item;
  }
  // The computers there are ROMs for, newest first (the numbers of apple2.cpp); 0 = the core chooses by the disk.
  const appleKinds = g => !g.system.drive ? [] : [4,3,2,1].filter(k => g.system[['','ii','plus','iie','enhanced'][k]] && (k > 2 ? g.system.lettersE : g.system.letters2));
  const computer = (files,request,io) => request.system === 'apple2' ? apple2(files,request,io) : msx(files,request,io);
  // The computer a game was first started on stays its own, so that its saves keep fitting when the
  // player adds another ROM later. {machine: 1-3, built: how it is put together, for msx/parts.c, picked: the player
  // chose the machine, pack: what is plugged in}
  const kinds = g => [1,2,3].filter(k => k === 1 ? g.system.msx1 || !g.disk : k === 2 ? g.system.msx2 && g.system.sub2 || !g.disk
    : g.system.msx2p && g.system.sub2p || !g.disk);
  const packIds = ['none','fm','scc','audio','moon','both','gm2','dos2'];
  function packs(g) {
    return ['none',g.system.fmpac && 'fm','scc','audio',g.system.moon && 'moon',g.disk && g.system.fmpac && 'both',!g.disk && g.system.gm2 && 'gm2',g.disk && g.system.dos2 && 'dos2'].filter(Boolean);
  }
  function setup(g) {
    if (g.active) return g.active;
    let kept = null;
    try { kept = JSON.parse(localStorage.getItem(g.key) || 'null'); } catch {}
    const index = (x,n) => Number.isInteger(x) && x >= 0 && x < n ? x : 0;
    if (g.dos) return {sound:index(kept?.sound,6),video:index(kept?.video,8),
      midi:g.check ? 0 : kept?.midi === 1 && g.music.gm ? 1 : kept?.midi === 2 && g.music.control ? 2 :
        (kept?.midi === 2 || kept?.midi === 3) && g.music.cmControl ? 3 : 0};
    if (g.apple) return {machine:appleKinds(g).includes(kept?.machine) ? kept.machine : 0,sound:index(kept?.sound,4)};
    const can = kinds(g), s = g.system, own = can.includes(kept?.machine);
    // A choice of the player and the machine in a save always win; otherwise what the disk is known to need, and then
    // the machine of the first time.
    const now = machineFor(g,own && kept.picked ? kept.machine : 0);
    const stays = own && (!g.disk || !now.sure && Number.isInteger(kept.built)), best = stays ? kept.machine : now.machine;
    // A disk loader may need both cartridge slots free. When the computer
    // already has an MSX-MUSIC ROM, it can play FM without an external PAC.
    // Old {machine,fm} preferences predate the pack menu and must still win.
    const internal = !kept && g.basic && best > 1 && s.music?.length === 0x4000;
    const pack = packs(g).includes(kept?.pack) ? kept.pack :
      !internal && s.fmpac && kept?.fm !== false ? 'fm' : 'none';
    return {machine:best,built:stays ? kept.built | 0 : now.built,pack,...(own && kept.picked && {picked:true})};
  }
  // The rules are those of the PC program (msx-files.js).
  function machineFor(g,hand) {
    const can = kinds(g), s = g.system, two = s.msx2 && s.sub2, plus = s.msx2p && s.sub2p;
    const how = globalThis.RetroMsxFiles.computerFor(g.games[0].bytes,{can,told:g.generation,hand,need:g.need});
    // A cartridge has its own rule, unless this one was tried and needs something else.
    if (!g.disk && (hand || !how.sure)) return {machine:hand || (two && (g.generation === 2 || !plus) ? 2 : 3),built:0,sure:''};
    return {machine:how.machine || can[0] || 0,built:how.cartridge | how.two << 1 | (how.ram >= 0 ? 16 | how.ram << 2 : 0),sure:how.sure};
  }
  // VHW1 and image bytes 4..7 live inside the checksummed state. Never change preferences for a failed restore.
  function select(system,backup,change,files) {
    const g = msxGame;
    if (!g || system !== (g.dos ? 'dos' : g.apple ? 'apple2' : 'msx')) return;
    const b = backup?.state, tagged = b?.length > 8 && String.fromCharCode(...b.subarray(0,4)) === 'VHW1';
    let now = change || setup(g);
    if (b && g.dos) now = tagged ? {sound:b[5],midi:b[6],video:b[7]} : {sound:0,midi:0,video:0};
    // Older CM-only installations wrote mode 2 for either pair.
    if (g.dos && now.midi === 2 && !g.music.control && g.music.cmControl) now = {...now,midi:3};
    if (b && g.apple) now = tagged ? {machine:b[4],sound:b[6]} : {...now,sound:0};
    if (b && !g.apple && !g.dos) {
      if (tagged) now = {machine:b[4]&3,built:b[4]>>2,pack:packIds[b[6]],...(now.picked && {picked:true})};
      else if (String.fromCharCode(...b.subarray(0,4)) === 'VMX1') now = {machine:b[9]&3,built:0,pack:b[9]&64 ? 'fm' : 'none'};
      if (!packs(g).includes(now.pack)) throw new Error(T("저장 상태와 배터리를 복원할 수 없습니다."));
    }
    g.active = now;
    g.files = files;
  }
  function remember() {
    const g = msxGame;
    if (g?.active && !g.check) try { localStorage.setItem(g.key,JSON.stringify(g.active)); } catch {}
  }
  // The block the next Worker of this engine gets (native-host.js); null for the other engines.
  function image(id) {
    const g = msxGame;
    if (!g || id !== (g.dos ? 'dosbox-pure' : g.apple ? 'applewin' : 'bluemsx')) return null;
    // "VDOS" and the title: the core finds the program that starts the game by it.
    const how = setup(g);
    if (g.dos) return new Uint8Array([86,68,79,83,0,how.sound,how.midi,how.video,...new TextEncoder().encode(g.title)]);
    const roles = g.apple ? APPLE : ROLE, list = g.games.map(p => [p.disk ? roles.disk : roles.game,p.bytes,p.kind | 0]);
    for (const [role,b] of Object.entries(g.system)) {
      if (role === 'fmpac' && !['fm','both'].includes(how.pack)) continue;
      if (['audio','moon','gm2','dos2'].includes(role) && how.pack !== role) continue;
      list.push([roles[role],b,0]);
    }
    if (['scc','both'].includes(how.pack)) list.push([ROLE.scc,new Uint8Array(1),0]);
    if (how.pack === 'audio' && !g.system.audio) list.push([ROLE.audio,new Uint8Array(1),0]);
    const out = new Uint8Array(8+list.reduce((n,[,b]) => n+8+(b.length+3 & ~3),0)), v = new DataView(out.buffer);
    out.set([...(g.apple ? [86,65,80,50] : [86,77,83,88]),how.machine | how.built << 2,list.length,g.apple ? how.sound : packIds.indexOf(how.pack)]);  // "VAP2", "VMSX"
    let at = 8;
    for (const [role,b,kind] of list) {
      out[at] = role;
      out[at+1] = kind;
      v.setUint32(at+4,b.length,true);
      out.set(b,at+8);
      at += 8+(b.length+3 & ~3);
    }
    return out;
  }
  // The two lines of the menu in a game: the computer and what is plugged in. change(apply) asks the
  // player, then starts the game again with it.
  function options(change) {
    const g = msxGame;
    if (!g) return [];
    const now = setup(g);
    const row = (key,label,values,note) => ({label,value:String(now[key]),note,
      choices:values.map((text,i) => [String(i),text]).filter(x => x[1]),set:v => change({...now,[key]:+v})});
    if (g.dos) return [
      row('sound',T("사운드카드"),[T("자동 (사운드블라스터 16 + 애드립)"),T("사운드블라스터 프로"),T("사운드블라스터 2.0"),T("애드립"),T("게임블라스터 (CMS)"),T("PC 스피커")]),
      row('midi',T("음악 (MIDI)"),[T("끔"),g.music.gm && T("제너럴 미디 (GM)"),g.music.control && 'MT-32',g.music.cmControl && 'CM-32L'],
        T("‘시작 프로그램 고르기’에서 SETUP을 열고 같은 소리 카드를 고르세요.")),
      row('video',T("그래픽카드"),[T("자동 (SVGA)"),'VGA','EGA','CGA',T("허큘리스 (흰색)"),T("허큘리스 (호박색)"),T("허큘리스 (초록색)"),T("탠디")],
        T("게임이 지원하는 카드를 고르세요. SETUP에서도 같은 카드를 골라야 할 수 있습니다."))
    ];
    if (g.apple) {
      const can = appleKinds(g), names = ['','Apple II','Apple II Plus','Apple IIe','Apple IIe (enhanced)'];
      const list = [row('sound',T("소리 카드"),[T("머킹보드 1장 (4번 슬롯)"),T("머킹보드 2장 (4·5번 슬롯)"),T("페이저 (4번 슬롯)"),T("없음")],
        T("게임이 슬롯을 물으면 4번을 고르세요."))];
      if (can.length > 1) list.unshift(row('machine',T("본체"),names.map((n,i) => i ? can.includes(i) && n : T("자동")),T("게임이 켜지지 않을 때만 바꿔 보세요.")));
      return list;
    }
    const can = kinds(g), list = [];
    if (can.length > 1) list.push({...row('machine',T("본체"),['','MSX','MSX2','MSX2+'].map((n,i) => can.includes(i) && n),T("게임이 켜지지 않을 때만 바꿔 보세요.")),
      set:v => change({...now,machine:+v,built:machineFor(g,+v).built,picked:true})});
    const names = {none:T("없음"),fm:T("FM팩"),scc:T("SCC 음원 카트리지 (SCC-I)"),audio:'MSX-AUDIO (Y8950)',moon:T("문사운드 (OPL4)"),gm2:T("게임마스터 2"),dos2:'MSX-DOS 2',both:T("FM팩 + SCC 음원 카트리지")};
    list.push({label:T("확장팩"),value:now.pack,choices:packs(g).map(k => [k,names[k]]),set:pack => change({...now,pack}),
      note:T("확장팩 롬을 게임 폴더에 넣고 다시 검사하면 여기에 나옵니다.")});
    return list;
  }
  // For the on-screen keyboard: where this game's keys are kept, and whether the computer has a
  // Japanese keyboard (byte 0x2C of its ROM; the free ROM has the international one).
  function keyboard() {
    const g = msxGame;
    if (!g) return null;
    if (g.dos) return {id:'vuvoretro-keys-'+g.key.slice(DOS_KEPT.length),system:'dos'};
    if (g.apple) return {id:'vuvoretro-keys-'+g.key.slice(APPLE_KEPT.length),system:'apple2'};
    const main = g.system[['','msx1','msx2','msx2p'][setup(g).machine]];
    return {id:'vuvoretro-keys-'+g.key.slice(KEPT.length),system:'msx',japanese:!!main && (main[0x2c] & 15) === 0};
  }
  globalThis.RetroDiscGame = Object.freeze({entry,computer,image,options,select,remember,takeFiles() { const saved = msxGame?.files; if (msxGame) msxGame.files = null; return saved; },keyboard,onDisk:() => !!msxGame?.disk,
    // What a disk of the running game is called, or null: then it only has its number.
    machineName:() => msxGame && !msxGame.apple && !msxGame.dos ? ['','MSX','MSX2','MSX2+'][setup(msxGame).machine] : '',
    discName:i => msxGame?.games?.[i]?.name || (!msxGame&&psNames[i]) || null,
    checking(on) { if (msxGame) msxGame.check = on; }});
})();
