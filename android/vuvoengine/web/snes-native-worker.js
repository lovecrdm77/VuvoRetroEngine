// Classic Worker for the native SNES core (sync-player.cjs puts this after the bsnes engine's own
// definition, ROM parser, digest and checksum). Same requests and answers as system-worker.js;
// the core itself runs in the app (NativeSnes.java) behind a message port the page hands over.
// Request: op byte, 3 pad bytes, payload. Reply: status byte (0 = ok), 3 pad bytes, payload.
let spec, identity, image, port, core = false, waiting = null, portReady;
const gotPort = new Promise(resolve => { portReady = resolve; });
function check(ok,message) {
  if (!ok) throw new Error(message);
}
function u32(v) { return new Uint8Array(new Uint32Array([v]).buffer); }
function call(op,message,...parts) {
  check(port && !waiting,T("엔진이 닫혔거나 작업 중입니다."));
  const size = 4+parts.reduce((a,p) => a+p.byteLength,0);
  const q = new Uint8Array(size);
  q[0] = op;
  let at = 4;
  for (const p of parts) { q.set(p,at); at += p.byteLength; }
  return new Promise((resolve,reject) => {
    waiting = data => {
      waiting = null;
      if (!(data instanceof ArrayBuffer) || data.byteLength < 4 || new Uint8Array(data)[0] !== 0) reject(new Error(message));
      else resolve(data);
    };
    port.postMessage(q.buffer,[q.buffer]);
  });
}
async function open({system,rom,backup}) {
  const target = definition.targets.find(t => t.system === system);
  check(!core && target && rom instanceof Uint8Array &&
    rom.byteLength > 0 && rom.byteLength <= definition.maxRom,T("기종 또는 게임 용량이 맞지 않습니다."));
  spec = {...definition,...target};
  image = prepareRom(rom,system);
  identity = {system,engine:spec.id+'@'+spec.version,romHash:await digest(rom)};
  await gotPort;
  const opened = new DataView(await call(1,T("카트리지를 시작할 수 없습니다."),image));
  const stateSize = opened.getUint32(4,true), sramSize = opened.getUint32(8,true);
  if (backup !== null) {
    check(backup && Object.keys(identity).every(k => backup[k] === identity[k]),
      T("다른 게임 또는 엔진의 저장본입니다."));
    check(backup.state instanceof Uint8Array && backup.state.length === stateSize &&
      backup.sram instanceof Uint8Array && backup.sram.length === sramSize,
      T("상태 또는 배터리 저장 길이가 맞지 않습니다."));
    check(backup.checksum === await checksum(backup),T("손상된 저장본입니다."));
    await call(4,T("저장 상태와 배터리를 복원할 수 없습니다."),u32(stateSize),backup.state,backup.sram);
  }
  core = true;
}
async function snapshot() {
  const d = await call(3,T("저장에 실패했습니다."));
  const v = new DataView(d), s = v.getUint32(4,true), m = v.getUint32(8,true);
  const result = {...identity,state:new Uint8Array(d,12,s).slice(),sram:new Uint8Array(d,12+s,m).slice()};
  result.checksum = await checksum(result);
  return result;
}
async function reset() {
  await call(5,T("배터리 저장에 실패했습니다."));
}
async function frame(mask) {
  check(Number.isInteger(mask) && mask >= 0 && mask <= spec.mask && !(mask & ~spec.mask),
    T("지원하지 않는 입력입니다."));
  const d = await call(2,T("화면 또는 소리 생성 실패"),u32(mask));
  const v = new DataView(d);
  const width = v.getUint32(4,true), height = v.getUint32(8,true), pairs = v.getUint32(12,true);
  const frameCount = v.getUint32(16,true), fps = v.getFloat64(20,true);
  check(pairs > 0 && pairs <= 2048 && Number.isFinite(fps) && fps > 0 && d.byteLength === 28+width*height*4+pairs*4,
    T("화면 또는 소리 생성 실패"));
  const rgba = new Uint8ClampedArray(d,28,width*height*4);
  const pcm = new Int16Array(d.slice(28+width*height*4));
  // Byte 1 set: the app already played this frame's sound (NativeSnes feeds NativeAudio).
  return {width,height,rgba,pcm,hz:spec.hz,fps,frameCount,fed:new Uint8Array(d,1,1)[0] === 1};
}
self.onmessage = async ({data}) => {
  if (data?.op === 'port') {
    port = data.port;
    port.onmessage = ({data}) => waiting?.(data);
    portReady();
    return;
  }
  try {
    let value;
    if (data.op === 'close') return self.close();
    if (data.op === 'open') await open(data);
    else {
      check(core,T("엔진이 열리지 않았습니다."));
      switch (data.op) {
        case 'reset': await reset(); break;
        case 'snapshot': value = await snapshot(); break;
        case 'frame': value = await frame(data.mask); break;
        default: throw new Error(T("알 수 없는 요청입니다."));
      }
    }
    const transfer = value ? [...new Set(Object.values(value).filter(ArrayBuffer.isView).map(v => v.buffer))] : [];
    self.postMessage({value},transfer);
  } catch (error) {
    self.postMessage({error:String(error.message || error)});
    self.close();
  }
};
