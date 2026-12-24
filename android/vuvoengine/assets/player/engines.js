(() => {
  'use strict';
  // Load engines.js then runtime.js as classic scripts. The host owns timing:
  // const info = RetroEngines.inspect('gba');
  // const next = await RetroEngines.open('gba', bytes, {signal});
  // current?.close(); current = next; // only after success
  // const {rgba,width,height,pcm,hz,frameCount,fps} = await current.frame(1 | 16);
  // rgba = Uint8ClampedArray, pcm = Int16Array (L,R). Await each call before
  // the next. Pass 0 to release keys. Pause host stepping during restore.
  // const slot = await current.snapshot(); await current.restore(slot, {signal});
  // await current.reset(); current.close();
  const keys = Object.freeze({A:1, B:2, Select:4, Start:8, Right:16, Left:32,
    Up:64, Down:128, R:256, L:512, X:1024, Y:2048, L2:4096, R2:8192});
  // Build-time allowlist. Review licensing, worker protocol, input, display,
  // audio and save compatibility before adding a definition. No URL loader.
  const nativeNds = !!(globalThis.VuvoRetroEngine ?? globalThis.VuvoRetroCheckHost)?.coreNative?.('nds');
  const definitions = [{
    engine:Object.freeze({id:'mgba',version:'0.3.1',license:'MPL-2.0 (mGBA)'}),
    targets:[
      {system:'gba',platform:0,extensions:['.gba','.agb'],display:[240,160],mask:1023},
      {system:'gb',platform:1,extensions:['.gb'],display:[160,144],mask:255},
      {system:'gbc',platform:1,extensions:['.gbc'],display:[160,144],mask:255}
    ]
  },{
    engine:Object.freeze({id:'binjnes',version:'e2f5871a28ff-v1',license:'MIT'}),
    targets:[{system:'nes',platform:0,extensions:['.nes'],display:[256,240],mask:255,
      limits:{rom:528+255*24576,state:256*1024,sram:65536}}]
  },{
    engine:Object.freeze({id:'totalsms',version:'8b51c351bc99-v1',license:'MIT'}),
    targets:['sms','gg'].map((system,platform) => ({
      system,platform,extensions:['.'+system],display:platform ? [160,144] : [256,192],
      mask:251,limits:{rom:1024*1024,state:256*1024,sram:32768}
    }))
  },{
    engine:Object.freeze({id:'bsnes',version:'11fa5e76-vr1',license:'GPL-3.0 (bsnes)'}),
    targets:[{system:'snes',platform:0,extensions:['.sfc','.smc','.fig','.swc'],display:[512,448],mask:4095,
      limits:{rom:0x400200,state:0x180000,sram:0x20000}}]
  },{
    engine:Object.freeze(nativeNds ? {id:'melonds',version:'1.1-b86390e4-v1',license:'GPL-3.0-or-later'} : {id:'skyemu',version:'e339dc73ef72-v1',license:'MIT'}),
    targets:[{system:'nds',platform:0,extensions:['.nds'],display:[256,384],mask:4095,
      limits:{rom:512*1024*1024,state:(nativeNds?16:12)*1024*1024,sram:8*1024*1024}}]
  },{
    // Mega Drive and PC Engine (2026-12-19): run in the VuvoRetro Engine app itself (native-cores.js),
    // never in a page. R is the C button and L is Z; the pad's MODE button is left out.
    engine:Object.freeze({id:'blastem',version:'b910633a2564-v1',license:'GPL-3.0-or-later (BlastEm)'}),
    targets:[{system:'md',platform:0,extensions:['.md','.gen','.smd'],display:[320,224],mask:4091,
      limits:{rom:16*1024*1024+512,state:4*1024*1024,sram:1024*1024}}]
  },{
    engine:Object.freeze({id:'geargrafx',version:'54476cf109e8-v1',license:'GPL-3.0-or-later (Geargrafx)'}),
    targets:[{system:'pce',platform:0,extensions:['.pce','.sgx'],display:[256,240],mask:255,
      limits:{rom:8*1024*1024+512,state:4*1024*1024,sram:256*1024}}]
  },{
    // PlayStation (2026-12-19): the discs stay where they are and the app's core reads them itself;
    // the page only holds a short text that names the game (RetroCarts.disc), hence the small limit.
    engine:Object.freeze({id:'pcsx-rearmed',version:'e18c57469424-v1',license:'GPL-2.0-or-later (PCSX ReARMed)'}),
    targets:[{system:'psx',platform:0,extensions:['.cue','.chd','.pbp','.bin','.img','.iso','.ccd','.mds','.m3u'],display:[320,240],mask:16383,
      limits:{rom:4096,state:8*1024*1024,sram:128*1024}}]
  },{
    // MSX (2026-12-20): cartridges and disks with the computer's own ROMs; the engine page puts them
    // into one block for the app's core and here only a short text names the game, as with PlayStation.
    engine:Object.freeze({id:'bluemsx',version:'75de53a3c851-v1',license:'GPL-2.0-or-later (blueMSX)'}),
    targets:[{system:'msx',platform:0,extensions:['.rom','.mx1','.mx2','.dsk','.di1','.di2'],display:[256,212],mask:4095,
      limits:{rom:4096,state:16*1024*1024,sram:8*1024*1024}}]
  },{
    // Apple II (2026-12-20): 5.25" disks with the computer's own ROMs, one block as with the MSX.
    engine:Object.freeze({id:'applewin',version:'b218caa6e7fb-v1',license:'GPL-2.0-or-later (AppleWin)'}),
    targets:[{system:'apple2',platform:0,extensions:['.woz','.dsk','.do','.po','.nib','.2mg'],display:[560,192],mask:4095 & ~(keys.L | keys.R),
      limits:{rom:4096,state:16*1024*1024,sram:8*1024*1024}}]
  },{
    // DOS (2026-12-20): the game's ZIP stays where it is and the app's core reads it there; here only
    // a short text names the game. The state is a whole PC's memory, packed.
    engine:Object.freeze({id:'dosbox-pure',version:'a4a0bab-v1',license:'GPL-2.0-or-later (DOSBox Pure)'}),
    targets:[{system:'dos',platform:0,extensions:['.dosz'],display:[640,480],mask:16383,
      limits:{rom:4096,state:64*1024*1024,sram:64*1024*1024}}]
  },{
    // VuvoRetro arcade build: MAME 0.244 in the mame0244-build27 browser build. It runs on the
    // page through arcade-player.js (RetroMame), not as a worker; this entry gives the library
    // its system name, engine version for saved states and the controls it offers.
    engine:Object.freeze({id:'mame',version:'0.244-wb27',license:'GPL-2.0-or-later (MAME 0.244)'}),
    targets:[{system:'arcade',platform:0,extensions:['.zip'],display:[448,576],mask:4095}]
  },{
    // VuvoRetro PSP build: PPSSPP at cac5340fd5f1 with the browser patches and VuvoRetro's
    // button call, a separate GPL program in engine/psp-* (source and build steps in
    // legal/PSP.md). It runs in its own frame through psp-player.js (RetroPsp), not as a worker.
    engine:Object.freeze({id:'ppsspp',version:'cac5340f-v1',license:'GPL-2.0-or-later (PPSSPP)'}),
    targets:[{system:'psp',platform:0,extensions:['.iso','.cso','.pbp','.elf'],display:[480,272],mask:4095}]
  }];
  const approved = new Map(), systems = new Map(), factories = new Map();
  for (const {engine,targets} of definitions) {
    if (approved.has(engine.id)) throw new Error(T("엔진 등록 중복"));
    approved.set(engine.id,engine);
    for (const target of targets) {
      if (systems.has(target.system)) throw new Error(T("기종 등록 중복"));
      systems.set(target.system,{...target,engine});
    }
  }
  function register(id, version, makeWorker) {
    const engine = approved.get(id);
    if (!engine || factories.has(id) || version !== engine.version || typeof makeWorker !== 'function') {
      throw new Error(T("등록할 수 없는 엔진입니다."));
    }
    factories.set(id,makeWorker);
  }
  function inspect(system) {
    if (!systems.has(system)) return null;
    const {engine,extensions,display,mask} = systems.get(system);
    return {system, engine, fileTypes:[...extensions],
      features:{input:Object.keys(keys).filter(k => keys[k] & mask), audio:'stereo-s16',
        display:[...display], snapshot:true, battery:true, players:1},
      available:factories.has(engine.id) && typeof Worker === 'function' && typeof WebAssembly === 'object'
        && typeof Blob === 'function' && typeof globalThis.URL?.createObjectURL === 'function'};
  }
  const aborted = () => new DOMException(T("취소했습니다."), 'AbortError');
  const refusal = text => Object.assign(new Error(text),{refused:true});
  function channel(factory) {
    const worker = factory();
    let pending, closed = false;
    function close(reason) {
      if (closed) return;
      closed = true;
      const cancel = pending;
      worker.onmessage = worker.onerror = worker.onmessageerror = null;
      if (reason || cancel) worker.terminate();
      else {
        try { worker.postMessage({op:'close'}); }
        finally { setTimeout(() => worker.terminate(), 200); }
      }
      cancel?.(reason || aborted());
    }
    worker.onerror = worker.onmessageerror = () => close(new Error(T("엔진 작업 오류")));
    worker.onmessage = ({data}) => {
      if (data?.error) close(new Error(data.error));
      // Not done, but the game goes on: a save there was no room for, a disc that is not there.
      else if (data?.refused) pending?.(refusal(data.refused));
      else pending?.(null, data.value);
    };
    function call(data, transfer = [], signal) {
      if (closed || pending) return Promise.reject(new Error(T("엔진이 닫혔거나 작업 중입니다.")));
      return new Promise((resolve, reject) => {
        const abort = () => close(aborted());
        const timer = setTimeout(() => close(new Error(T("엔진 응답 시간 초과"))),
          data.op === 'open' || data.op === 'load' ? 20000 : 5000);
        pending = (err, result) => {
          pending = null;
          clearTimeout(timer);
          signal?.removeEventListener('abort', abort);
          if (err) reject(err);
          else resolve(result);
        };
        try {
          if (signal?.aborted) return abort();
          signal?.addEventListener('abort', abort, {once:true});
          worker.postMessage(data, transfer);
        } catch (error) { close(error); }
      });
    }
    return {call, close};
  }
  // Optional backup loads in the new worker before its first frame.
  const open = (system,bytes,options) => start(system,bytes,options);
  // The player and scanner own a fresh verified NDS buffer. Transfer that
  // buffer once. A later transactional restore can re-read the File, but
  // only with the exact same proof and content ID. Public open() still
  // keeps an independent copy and never detaches its caller's data.
  function takeCartridge(cart,entry,options) {
    const {system,bytes,id}=cart;
    if (system!=='nds') return open(system,bytes,options);
    if (entry?.system!==system || entry.size!==bytes.byteLength ||
        !(bytes instanceof Uint8Array) || bytes.byteLength!==bytes.buffer.byteLength ||
        !/^[a-f0-9]{64}$/.test(id)) throw new Error(T("검사한 NDS 게임을 다시 골라 주세요."));
    return start(system,bytes,options,{entry,id});
  }
  async function start(system, bytes, {signal,backup = null} = {}, source = null) {
    if (!inspect(system)?.available) throw new Error(T("사용할 수 없는 시스템입니다."));
    const {engine,platform,mask:allowed,limits} = systems.get(system);
    const factory = factories.get(engine.id);
    if (signal?.aborted) throw aborted();
    if (!(bytes instanceof ArrayBuffer || bytes instanceof Uint8Array) || !bytes.byteLength) {
      throw new TypeError(T("비어 있지 않은 ArrayBuffer 또는 Uint8Array가 필요합니다."));
    }
    if (limits && bytes.byteLength > limits.rom) throw new Error(T("지원하는 게임 용량을 넘었습니다."));
    let rom = source ? bytes : bytes instanceof ArrayBuffer ? new Uint8Array(bytes.slice(0)) : new Uint8Array(bytes);
    let active, candidate, busy = false, closed = false, discs = null;
    async function prepare(backup, signal) {
      if (signal?.aborted) throw aborted();
      if (limits && backup !== null) {
        // Only bounded fields cross the Worker boundary, even for subarrays
        // of much larger buffers. The core verifies exact sizes and hashes.
        const {system:target,engine:version,romHash,checksum,state,sram} = backup;
        const hash = v => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v);
        const legacy = system === 'nds' && nativeNds && version === 'skyemu@e339dc73ef72-v1';
        if (target !== system || (!legacy && version !== engine.id+'@'+engine.version) ||
            !hash(romHash) || !hash(checksum) || !(state instanceof Uint8Array) ||
            !state.length || state.length > limits.state ||
            !(sram instanceof Uint8Array) || sram.length > limits.sram) {
          throw new Error(T("저장본의 기종·엔진 또는 크기가 맞지 않습니다."));
        }
        backup = {system,engine:version,romHash,checksum,
          state:new Uint8Array(state),sram:new Uint8Array(sram)};
      }
      let copy;
      if (!source) copy=rom.slice();
      else if (rom) { copy=rom; rom=null; }
      else {
        const fresh=await RetroCarts.read(source.entry,{signal});
        if (closed || signal?.aborted) throw aborted();
        if (fresh.id!==source.id || fresh.system!==system) throw new Error(T("게임 내용이 바뀌었습니다."));
        copy=fresh.bytes;
      }
      const next = candidate = channel(factory);
      try {
        const opened = await next.call({op:'open', system, platform, rom:copy, backup, expected:source?.id},
          [copy.buffer], signal);
        if (closed || signal?.aborted) throw aborted();
        const previous = active;
        active = next;
        discs = opened?.discs ?? null;
        previous?.close();
      } catch (error) {
        next.close(error);
        throw error;
      } finally { candidate = null; }
    }
    await prepare(backup, signal);
    async function exclusive(action) {
      if (closed || busy) throw new Error(T("실행이 끝났거나 작업 중입니다."));
      busy = true;
      try { return await action(); }
      finally { busy = false; }
    }
    return Object.freeze({
      system, engine,
      // The app's core holds one game at a time: another one that opens takes this one's place.
      single:factory.single === true,
      frame(mask = 0,pen = null) {
        return exclusive(() => {
          if (!Number.isInteger(mask) || mask < 0 || mask > allowed || (mask & ~allowed)) {
            throw new RangeError(T("지원하지 않는 입력입니다."));
          }
          if (system==='nds' && pen) {
            const {x,y}=pen;
            if (!Number.isInteger(x) || !Number.isInteger(y) || x<0 || y<0 || x>255 || y>191) throw new RangeError(T("터치 화면 밖입니다."));
            return active.call({op:'frame',mask,pen:{x,y}});
          }
          // The home computers have a keyboard: pen carries {keys: one bit a key, skip: frames to run unseen first,
          // touch: the fingers on the picture of a DOS game, 5 bytes}.
          const computer = system==='msx' || system==='apple2' || system==='dos';
          const made = computer && pen ? active.call({op:'frame',mask,keys:pen.keys ?? null,skip:pen.skip | 0,touch:pen.touch ?? null}) :
            active.call({op:'frame', mask});
          if (!computer) return made;
          // They also put in the disk a game waits for by themselves: every picture tells which one is in.
          return made.then(v => {
            if (discs && v.disc !== undefined && v.disc !== discs.index) {
              discs = {...discs,index:v.disc};
              dispatchEvent(new CustomEvent('vuvoretro-disc',{detail:v.disc}));
            }
            return v;
          });
        });
      },
      // A game on several discs: {count,index} of the one in the drive, else null.
      discs: () => discs && {...discs},
      disc: index => exclusive(async () => { discs = (await active.call({op:'disc',index})).discs; }),
      // list: a DOS game starts again with the list of its programs.
      reset: (list = false) => exclusive(() => active.call({op:'reset',list:list === true})),
      // A DOS game: prepare() takes its memory at once, snapshot(true) gets it packed a little later.
      prepare: () => exclusive(() => active.call({op:'prepare'})),
      snapshot: (early = false, background = false) => exclusive(async () => {
        const made = await active.call({op:'snapshot',early:early === true,background:background === true});
        // What could not be loaded again (the same limits as in prepare) must not replace an older save.
        if (limits && (made.state.length > limits.state || made.sram.length > limits.sram)) throw refusal(T("저장할 내용이 너무 커서 저장하지 못했습니다."));
        return made;
      }),
      // Back to a moment of this same run (a mark of the player's). Refused: the game goes on as it was.
      load: backup => exclusive(async () => {
        if (engine.id === 'skyemu') throw refusal(T("이 게임은 상태를 저장할 수 없습니다."));
        const now = await active.call({op:'load',backup});
        if (now?.discs) discs = now.discs;
      }),
      restore(backup, {signal} = {}) {
        return exclusive(() => {
          if (!backup || !(backup.state instanceof Uint8Array) || !backup.state.length ||
              !(backup.sram instanceof Uint8Array)) throw new Error(T("백업 형식 오류"));
          return prepare(backup, signal);
        });
      },
      close() {
        closed = true;
        rom = null;
        candidate?.close(aborted());
        active.close();
      }
    });
  }
  globalThis.RetroEngines = Object.freeze({register, inspect, open, takeCartridge, keys});
})();
