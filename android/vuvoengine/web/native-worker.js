// Classic Worker for a core that runs in the app (sync-player.cjs puts this after the engine's
// definition, prepareRom, digest and checksum). Same requests and answers as system-worker.js;
// the core itself is behind a message port the page hands over (NativeCore.java).
// definition.core: one of the libretro cores (cores-native/jni.cpp), 0 or absent = bsnes.
// Request: op byte, 3 pad bytes, payload. Reply: status byte (0 = ok), 3 pad bytes, payload.
let spec, identity, image, given = null, port, core = false, waiting = null, portReady;
const gotPort = new Promise(resolve => { portReady = resolve; });
function check(ok,message) {
  if (!ok) throw new Error(message);
}
function u32(v) { return new Uint8Array(new Uint32Array([v]).buffer); }
let hz, gameFiles;
function call(op,message,...parts) {
  check(port && !waiting,T("엔진이 닫혔거나 작업 중입니다."));
  const size = 4+parts.reduce((a,p) => a+p.byteLength,0);
  const q = new Uint8Array(size);
  q.set(op);
  let at = 4;
  for (const p of parts) { q.set(p,at); at += p.byteLength; }
  return new Promise((resolve,reject) => {
    waiting = data => {
      waiting = null;
      const whole = data instanceof ArrayBuffer && data.byteLength >= 4;
      if (!whole || new Uint8Array(data)[0] !== 0) reject(Object.assign(new Error(message),{refused:whole}));
      else resolve(data);
    };
    port.postMessage(q.buffer,[q.buffer]);
  });
}
async function open({system,rom,backup,expected}) {
  const target = definition.targets.find(t => t.system === system);
  check(!core && target && rom instanceof Uint8Array &&
    rom.byteLength > 0 && rom.byteLength <= definition.maxRom,T("기종 또는 게임 용량이 맞지 않습니다."));
  spec = {...definition,...target};
  // An MSX game comes as one block of all its files, apart from the text that names it (disc-game.js).
  check(!definition.block || given,T("카트리지를 시작할 수 없습니다."));
  image = given ?? prepareRom(rom,system);
  given = null;
  identity = {system,engine:spec.id+'@'+spec.version,romHash:await digest(rom)};
  await gotPort;
  if (system === 'nds') {
    check(!expected || expected === identity.romHash,T("검사한 NDS 게임과 내용이 다릅니다."));
    const error = T("이 NDS 게임의 실행 영역이나 저장 방식을 지원하지 않습니다.");
    const native = identity;
    let legacy = false;
    if (backup) {
      legacy = backup.engine === 'skyemu@e339dc73ef72-v1';
      if (legacy) identity = {...native,engine:backup.engine};
      check(Object.keys(identity).every(k => backup[k] === identity[k]) &&
        backup.checksum === await checksum(backup), T("다른 게임의 저장본이거나 손상된 저장본입니다."));
      identity = native;
    }
    await call([1,7],error,u32(rom.length));
    // Keep large cartridges out of a single WebView binder message.
    const chunk = 1024*1024;
    for (let i=0;i<rom.length;i+=chunk) await call([7],error,rom.subarray(i,i+chunk));
    image = null;
    if (backup) {
      const state = legacy ? new Uint8Array() : backup.state;
      await call([4,legacy?1:0],T("저장 상태와 배터리를 복원할 수 없습니다."),u32(state.length),state,backup.sram);
    }
    hz = 48000;
    core = true;
    return;
  }
  const opened = new DataView(await call([1,definition.core || 0],T("카트리지를 시작할 수 없습니다."),image));
  const stateSize = opened.getUint32(4,true), sramSize = opened.getUint32(8,true);
  hz = definition.core ? opened.getUint32(12,true) : spec.hz;
  if (backup !== null) {
    check(backup && Object.keys(identity).every(k => backup[k] === identity[k]),
      T("다른 게임 또는 엔진의 저장본입니다."));
    // The libretro cores' states may differ a little in length; the app checks them itself.
    check(backup.state instanceof Uint8Array && backup.sram instanceof Uint8Array &&
      (definition.core ? backup.state.length > 0 : backup.state.length === stateSize && backup.sram.length === sramSize),
      T("상태 또는 배터리 저장 길이가 맞지 않습니다."));
    check(backup.checksum === await checksum(backup),T("손상된 저장본입니다."));
    const state = hardware() && String.fromCharCode(...backup.state.subarray(0,4)) === 'VHW1' ? backup.state.subarray(8) : backup.state;
    await call([4],T("저장 상태와 배터리를 복원할 수 없습니다."),u32(state.length),state,backup.sram);
  } else if (gameFiles?.length && hardware()) {
    await call([4,1],T("저장 상태와 배터리를 복원할 수 없습니다."),gameFiles);
    gameFiles = null;
  }
  core = true;
  return definition.discs ? disc(-1) : undefined;
}
// Back to a moment of this run. It must be of this very game and hardware: checked before the core sees it.
async function load(b) {
  const no = T("저장 상태와 배터리를 복원할 수 없습니다."), refuse = () => { throw Object.assign(new Error(no),{refused:true}); };
  if (!b || !Object.keys(identity).every(k => b[k] === identity[k]) || !(b.state?.length > 0) || !b.sram) refuse();
  let state = b.state;
  if (hardware()) {
    if ([86,72,87,49,...image.subarray(4,8)].some((v,i) => state[i] !== v)) refuse();
    state = state.subarray(8);
  }
  await call([4],no,u32(state.length),state,b.sram);
  return definition.discs ? disc(-1) : undefined;
}
// PlayStation: another disc into the drive, -1 only asks. The answer: how many, and which one is in.
async function disc(index) {
  const d = new DataView(await call([6],T("디스크를 바꾸지 못했습니다."),u32(index)));
  return {discs:{count:d.getUint32(4,true),index:d.getUint32(8,true),second:d.byteLength>=16?d.getInt32(12,true):-1}};
}
// early: the one prepared while the game went on (a DOS game's memory takes long to pack).
function hardware() { return ['msx','apple2','dos'].includes(identity.system); }
async function snapshot(early,background) {
  const d = await call([3,early ? 2 : 0],T("저장에 실패했습니다."));
  const v = new DataView(d), s = v.getUint32(4,true), m = v.getUint32(8,true);
  const result = {...identity,state:new Uint8Array(d,12,s).slice(),sram:new Uint8Array(d,12+s,m).slice()};
  if (hardware()) {
    const tagged = new Uint8Array(8+s);
    tagged.set([86,72,87,49,...image.subarray(4,8)]);
    tagged.set(result.state,8);
    result.state = tagged;
  }
  if (!background) result.checksum = await checksum(result);
  return result;
}
// list: a DOS game starts again with the list of its programs.
async function reset(list) {
  await call([5,list ? 1 : 0],T("배터리 저장에 실패했습니다."));
}
async function frame(mask,keys,skip = 0,touch = null,pen = null,pads = null,apple = 0) {
  const ds = identity.system === 'nds';
  if (ds) keys = new Uint8Array(pen ? [1,pen.x,pen.y,0] : 4);
  check(Number.isInteger(mask) && mask >= 0 && mask <= spec.mask && !(mask & ~spec.mask),
    T("지원하지 않는 입력입니다."));
  const d = await call([2,skip,identity.system==='apple2'?apple&127:0],T("화면 또는 소리 생성 실패"),u32(mask),keys ?? new Uint8Array(touch ? 13 : 0),touch ?? new Uint8Array(0),pads?.byteLength===36&&!ds ? pads : new Uint8Array(0));
  const v = new DataView(d);
  const width = v.getUint32(4,true), height = v.getUint32(8,true), pairs = v.getUint32(12,true);
  const frameCount = v.getUint32(16,true) & 0xffffff, disc = v.getUint8(19), fps = v.getFloat64(20,true);
  check(pairs <= 4096 && Number.isFinite(fps) && fps > 0 && d.byteLength === 28+width*height*4+pairs*4,
    T("화면 또는 소리 생성 실패"));
  if (ds) check(width===256 && height===384 && hz===48000,T("NDS 소리 처리 오류"));
  const rgba = new Uint8ClampedArray(d,28,width*height*4);
  const pcm = new Int16Array(d.slice(28+width*height*4));
  // The picture's shape on the TV: told by the core; a SNES hi-res or interlaced picture is as wide
  // and as tall as the plain 256-pixel one.
  const aspect = definition.core ? v.getUint16(2,true)/10000 : (width > 256) === (height > 240) ? 0 :
    Math.min(width,256)/(height > 240 ? height/2 : height);
  // Byte 1 set: the app already played this frame's sound (NativeCore feeds NativeAudio).
  return {width,height,rgba,pcm,aspect,hz,fps,frameCount,...(ds ? {nds:true} : {}),menu:v.getUint8(1) === 2,...(disc ? {disc:disc-1} : null),fed:new Uint8Array(d,1,1)[0] === 1};
}
self.onmessage = async ({data}) => {
  if (data?.op === 'image') { given = data.image; gameFiles = data.files; return; }
  if (data?.op === 'port') {
    port = data.port;
    port.onmessage = ({data}) => waiting?.(data);
    portReady();
    return;
  }
  try {
    let value;
    if (data.op === 'close') return self.close();
    if (data.op === 'open') value = await open(data);
    else {
      check(core,T("엔진이 열리지 않았습니다."));
      switch (data.op) {
        case 'reset': await reset(data.list); break;
        case 'prepare': await call([3,1],T("저장에 실패했습니다.")); break;
        case 'snapshot': value = await snapshot(data.early,data.background); break;
        case 'frame': value = await frame(data.mask,data.keys,data.skip,data.touch,data.pen,data.pads,data.apple); break;
        case 'load': value = await load(data.backup); break;
        case 'disc': value = await disc(data.index); break;
        default: throw new Error(T("알 수 없는 요청입니다."));
      }
    }
    const transfer = value ? [...new Set(Object.values(value).filter(ArrayBuffer.isView).map(v => v.buffer))] : [];
    self.postMessage({value},transfer);
  } catch (error) {
    // The game itself goes on when these could not be done.
    if (error.refused && ['prepare','snapshot','load','disc'].includes(data.op)) return self.postMessage({refused:error.message});
    self.postMessage({error:String(error.message || error)});
    self.close();
  }
};
