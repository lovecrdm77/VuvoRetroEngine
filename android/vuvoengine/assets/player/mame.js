(() => {
  'use strict';
  // RetroMame: runs one MAME browser bundle (packaged by scripts/prepare-arcade-engine.cjs)
  // for one arcade set assembled by RetroArcade.assemble, offline, on PC or phone.
  //   const data = await RetroMame.loadCatalog({base:'data/'}); const cat = RetroArcade.catalog(data);
//   const s = await RetroMame.open({base:'engine/', host, game:await RetroArcade.assemble(result), signal});
  //   s.press('coin1',true); s.press('coin1',false); s.pause(); s.resume();
  //   const state = await s.snapshot(); await s.restore(state); s.close();
  // The engine's glue runs inside one function with guarded stand-ins for the page's
  // window, document, navigator, timers and audio: it reaches no network, storage,
  // page keyboard, gamepad, microphone or title, and everything it started ends at close.
  // The user's set is guest data for the emulated board only.
  const MiB = 1024 * 1024;
  const limits = Object.freeze({wasm:64 * MiB,data:64 * MiB,gzip:32 * MiB,partText:8 * MiB,log:2000,state:256 * MiB});
  // MAME's default keyboard for player 1 and 2 (SDL scancodes), the only input path.
  const controls = Object.freeze({up:82,down:81,left:80,right:79,
    button1:224,button2:226,button3:44,button4:225,button5:29,button6:27,
    start1:30,start2:31,coin1:34,coin2:35,service1:38,
    // Player 2 as in MAME 0.244 inpttype.ipp: R F D G for the stick, A S for buttons 1 and 2.
    p2up:21,p2down:9,p2left:7,p2right:10,p2button1:4,p2button2:22,p2button3:20,p2button4:26});
  // Packed files asked for by open() or loadCatalog(): bundle (or 'catalog') -> {info,factory,parts[],compiled}.
  // Only the engine of the last game opened stays compiled; a page that opens games from
  // several bundles in turn does not keep a large compiled engine for each.
  const engines = new Map();
  // Saved state header: 'VRAS', format 1, 3 zero bytes, then the 32-byte game id.
  const MAGIC = Uint8Array.of(0x56,0x52,0x41,0x53,1,0,0,0), HEAD = 40;
  let active = null;

  function define(info,factory) {
    if (!info || !/^[a-z0-9]{1,16}$/.test(info.bundle)) return;
    if (info.kind === 'data' ? factory !== null : typeof factory !== 'function') return;
    const e = engines.get(info.bundle);
    if (!e || e.info || !e.expect) return; // only what open() asked for, once
    e.info = info; e.factory = factory;
  }
  function part(bundle,index,text) {
    const e = engines.get(bundle);
    if (!e?.info || !Number.isInteger(index) || index < 0 || index >= e.info.parts || e.parts[index] !== undefined) return;
    if (typeof text !== 'string' || text.length > limits.partText) return;
    e.parts[index] = text;
  }

  // ---- loading -------------------------------------------------------------
  function script(src,signal) {
    return new Promise((resolve,reject) => {
      const el = document.createElement('script');
      const done = ok => { el.remove(); signal?.removeEventListener('abort',stop); ok ? resolve() : reject(new Error(T("엔진 파일을 읽지 못했습니다."))); };
      const stop = () => done(false);
      el.async = false; el.src = src;
      el.onload = () => done(true); el.onerror = () => done(false);
      signal?.addEventListener('abort',stop,{once:true});
      document.head.append(el);
    });
  }
  function base64(text) {
    if (typeof Uint8Array.fromBase64 === 'function') return Uint8Array.fromBase64(text);
    const bin = atob(text), out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  async function gunzip(bytes,max,signal) {
    if (typeof DecompressionStream !== 'function') throw new Error(T("이 브라우저는 압축 해제를 지원하지 않아 아케이드를 열 수 없습니다."));
    const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')).getReader();
    const out = new Uint8Array(max); let at = 0;
    for (;;) {
      if (signal?.aborted) { reader.cancel(); throw new DOMException(T("취소했습니다."),'AbortError'); }
      const {done,value} = await reader.read();
      if (done) break;
      if (at + value.length > max) { reader.cancel(); throw new Error(T("엔진 크기가 예상과 다릅니다.")); }
      out.set(value,at); at += value.length;
    }
    return at === max ? out : null;
  }
  async function sha256(bytes) {
    if (globalThis.crypto?.subtle) {
      const d = new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
      return Array.from(d,b => b.toString(16).padStart(2,'0')).join('');
    }
    return sha256js(bytes);
  }
  // Plain SHA-256 for pages without SubtleCrypto.
  function sha256js(bytes) {
    const k = new Uint32Array(64), h = new Uint32Array([0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19]);
    for (let i = 0, n = 2; i < 64; n++) {
      let p = true; for (let d = 2; d * d <= n; d++) if (n % d === 0) { p = false; break; }
      if (p) k[i++] = (Math.cbrt(n) % 1) * 2 ** 32;
    }
    const len = bytes.length, total = Math.ceil((len + 9) / 64) * 64;
    const w = new Uint32Array(64), block = new Uint8Array(64), view = new DataView(block.buffer);
    for (let off = 0; off < total; off += 64) {
      for (let i = 0; i < 64; i++) {
        const at = off + i;
        block[i] = at < len ? bytes[at] : at === len ? 0x80 : 0;
      }
      if (off + 64 === total) { view.setUint32(56,Math.floor(len / 2 ** 29)); view.setUint32(60,len * 8 >>> 0); }
      for (let i = 0; i < 16; i++) w[i] = view.getUint32(i * 4);
      for (let i = 16; i < 64; i++) {
        const a = w[i-15], b = w[i-2];
        w[i] = ((a >>> 7 | a << 25) ^ (a >>> 18 | a << 14) ^ a >>> 3) + w[i-16] + ((b >>> 17 | b << 15) ^ (b >>> 19 | b << 13) ^ b >>> 10) + w[i-7];
      }
      let [a,b,c,d,e,f,g,hh] = h;
      for (let i = 0; i < 64; i++) {
        const t1 = hh + ((e >>> 6 | e << 26) ^ (e >>> 11 | e << 21) ^ (e >>> 25 | e << 7)) + (e & f ^ ~e & g) + k[i] + w[i] >>> 0;
        const t2 = ((a >>> 2 | a << 30) ^ (a >>> 13 | a << 19) ^ (a >>> 22 | a << 10)) + (a & b ^ a & c ^ b & c) >>> 0;
        hh = g; g = f; f = e; e = d + t1 >>> 0; d = c; c = b; b = a; a = t1 + t2 >>> 0;
      }
      h[0] += a; h[1] += b; h[2] += c; h[3] += d; h[4] += e; h[5] += f; h[6] += g; h[7] += hh;
    }
    return Array.from(h,x => x.toString(16).padStart(8,'0')).join('');
  }

  // One packed file set (an engine or the catalog): its first script, its base64 parts,
  // then the gzip and the unpacked bytes each checked for size and SHA-256.
  async function unpacked(key,first,partName,kind,base,signal,report) {
    let e = engines.get(key);
    if (!e) { e = {expect:true,info:null,factory:null,parts:[],compiled:null}; engines.set(key,e); }
    try {
      if (!e.info) await script(base+first,signal);
      const info = e.info;
      const body = kind === 'data' ? info?.data : info?.wasm;
      if (!info || info.bundle !== key || (info.kind === 'data') !== (kind === 'data') || !(info.parts > 0 && info.parts <= 64) ||
        !(body?.size > 0 && body.size <= limits[kind]) || !/^[0-9a-f]{64}$/.test(body.sha256 ?? ''))
        throw new Error(T("아케이드 자료 정보가 올바르지 않습니다."));
      for (let i = 0; i < info.parts; i++) {
        report?.(kind === 'data' ? 'catalog' : 'engine',i,info.parts);
        if (e.parts[i] === undefined) await script(base+partName(i),signal);
        if (typeof e.parts[i] !== 'string') throw new Error(T("아케이드 자료 일부가 없습니다."));
      }
      const gz = base64(e.parts.join(''));
      e.parts = [];
      if (gz.length !== info.gzip.size || gz.length > limits.gzip || await sha256(gz) !== info.gzip.sha256)
        throw new Error(T("아케이드 자료가 고정한 지문과 다릅니다."));
      const bytes = await gunzip(gz,body.size,signal);
      if (!bytes || await sha256(bytes) !== body.sha256) throw new Error(T("아케이드 자료가 고정한 지문과 다릅니다."));
      return {e,bytes};
    } catch (err) {
      // Nothing half-loaded is kept: the next try reads every file again.
      if (!e.compiled) engines.delete(key);
      throw err;
    }
  }
  // The bundle's glue and checked, compiled code, kept for later sessions of this bundle.
  async function engine(bundle,base,signal,report) {
    if (!/^[a-z0-9]{1,16}$/.test(bundle) || bundle === 'catalog') throw new Error(T("알 수 없는 아케이드 엔진입니다."));
    for (const [k,other] of engines) if (k !== bundle && k !== 'catalog' && other.compiled) engines.delete(k);
    const have = engines.get(bundle);
    if (have?.compiled) return have;
    const {e,bytes} = await unpacked(bundle,'mame-'+bundle+'.js',i => 'mame-'+bundle+'.'+i+'.js','wasm',base,signal,report);
    report?.('compile',0,1);
    try { e.compiled = await WebAssembly.compile(bytes); }
    catch (err) { engines.delete(bundle); throw err; }
    return e;
  }
  // A previous boot proves the game, not the continued availability of its
  // local engine files. Use the same checked, single-bundle loader as open().
  async function checkCachedEngine(bundle,signal) {
    if (signal?.aborted) throw new DOMException(T("취소했습니다."),'AbortError');
    if (active) throw new Error(T("아케이드 게임 실행이 끝나지 않았습니다."));
    if (engines.get(bundle)?.compiled) return;
    const claim = {}, controller = new AbortController();
    const cancel = () => controller.abort();
    const timer = setTimeout(cancel,60000);
    signal?.addEventListener('abort',cancel,{once:true});
    active = claim;
    try {
      await engine(bundle,'engine/',controller.signal);
      if (controller.signal.aborted) throw new DOMException(T("검사를 마치지 못했습니다."),'AbortError');
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort',cancel);
      if (active === claim) active = null;
    }
  }
  // The arcade catalog data (for RetroArcade.catalog), read on demand and not kept here.
  async function loadCatalog({base = '',signal,onProgress} = {}) {
    engines.delete('catalog');
    const {bytes} = await unpacked('catalog','arcade-data.js',i => 'arcade-data.'+i+'.js','data',base,signal,
      (what,i,n) => { try { onProgress?.(what,i,n); } catch {} });
    engines.delete('catalog');
    return JSON.parse(new TextDecoder().decode(bytes));
  }

  // ---- one session ----------------------------------------------------------
  async function open({bundle,base = '',host,game,signal,onStatus,beforeFrame,volume = 1,probe = false} = {}) {
    // The engine is the one the catalog chose for this game; a caller cannot point it elsewhere.
    if (game?.bundle !== undefined && bundle !== undefined && bundle !== game.bundle) throw new Error(T("이 게임의 엔진이 아닙니다."));
    bundle = game?.bundle ?? bundle;
    if (active) throw new Error(T("이미 실행 중인 아케이드 게임이 있습니다. 먼저 닫으세요."));
    if (typeof HTMLElement !== 'function' || !(host instanceof HTMLElement)) throw new Error(T("게임 화면 자리가 없습니다."));
    if (!game || !/^[a-z0-9_]{1,16}$/.test(game.machine ?? '') || !Array.isArray(game.files) || !game.files.length)
      throw new Error(T("목록에서 아케이드 게임을 다시 선택하세요."));
    const claim = {}; active = claim;
    // After close, nothing more is reported for this game (a new game has its own reports).
    let quiet = false;
    const status = (state,detail) => {
      if (quiet) return;
      if (state === 'closed' || state === 'failed' || state === 'exited') quiet = true;
      try { onStatus?.(state,detail); } catch {}
    };
    try {
      const e = await engine(bundle,base,signal,(what,i,n) => status('loading',{what,i,n}));
      const roms = [];
      for (const f of game.files) {
        if (!/^[a-z0-9_]{1,16}$/.test(f.set) || !/^[^\\/:\x00-\x1f\x7f]{1,255}$/.test(f.name) || f.name === '.' || f.name === '..')
          throw new Error(T("게임 세트 파일 이름이 올바르지 않습니다."));
        roms.push({dir:f.set,name:f.name,bytes:new Uint8Array(await f.file.arrayBuffer())});
        if (signal?.aborted) throw new DOMException(T("취소했습니다."),'AbortError');
      }
      const s = await start(e,game,roms,host,signal,status,volume,claim,beforeFrame,probe);
      return s;
    } catch (err) {
      if (active === claim) active = null;
      throw err;
    }
  }

  // VuvoRetro Engine app: arcade sound goes to the app's Android AudioTrack (NativeAudio.java), with
  // its own reserve and speed matching, like the other machines (2026-12-18: the page's WebAudio
  // queue broke up whenever a heavy game fell behind). One port serves every game of the page.
  let nativePortWait = null;
  function nativeAudio() {
    const app = globalThis.VuvoRetroEngine;
    try { if (!app?.audioNative?.()) return null; } catch { return null; }
    nativePortWait ??= new Promise(resolve => {
      const take = e => {
        if (e.data !== 'vuvo-audio-port' || !e.ports?.[0]) return;
        removeEventListener('message',take);
        resolve(e.ports[0]);
      };
      addEventListener('message',take);
      app.audioPort();
    });
    return nativePortWait;
  }

  function start(e,game,roms,host,signal,status,volume,claim,beforeFrame,probe) {
    return new Promise((resolve,reject) => {
      let alive = true, ready = false, paused = false, settled = false, failure = null, problem = null;
      const timeouts = new Set(), intervals = new Set(), listeners = [], log = [];
      const keys = new Set();
      let frames = 0, audioFrames = 0, audioPeak = 0, audioSum = 0, audioCount = 0, raf = 0, last = 0, debt = 0, speed = 1;
      let clockAt = performance.now(), clockFrom = clockAt;
      const clock = () => clockFrom + (performance.now() - clockAt) * speed;
      const nativeWait = probe ? null : nativeAudio();
      const RealAudio = probe || nativeWait ? null : globalThis.AudioContext ?? globalThis.webkitAudioContext;
      let audio = null;
      try { audio = RealAudio ? new RealAudio({sampleRate:48000}) : null; } catch { try { audio = new RealAudio(); } catch {} }
      const gain = audio?.createGain();
      if (gain) { gain.gain.value = Math.max(0,Math.min(1,volume)); gain.connect(audio.destination); }
      // What actually leaves the session's audio graph (level meter for the player and tests).
      const meter = audio?.createAnalyser();
      if (meter) { meter.fftSize = 2048; gain.connect(meter); }
      const level = new Float32Array(2048);
      // Arcade sound: MAME's own web player keeps no reserve and empties its buffer every
      // 85 ms, so frames that arrive in pairs (slow phones) cut the music many times a second.
      // Queue each frame's samples ahead instead; the lead grows when the queue runs dry.
      let soundAt = 0, lead = 0.08;
      const queued = new Set();
      // Native sound: messages are [int op][int rate][int16 stereo]; op 1 sound, 2 stop, 3 mute flag.
      let ticket = 0;
      const app = globalThis.VuvoRetroEngine;
      const end = () => { if (ticket) { const old = ticket; ticket = 0; app.audioEnd(old); } };
      const mode = () => { if (ticket) app.audioMode(ticket,nativeMuted,speed > 1); };
      let port = null, nativeMuted = !(volume > 0);
      const send = (op,hz,h,at,n) => {
        if (!port || !ticket || nativeMuted || op !== 1) return;
        const buf = new ArrayBuffer(12 + (n ? n*4 : 0)), head = new Int32Array(buf,0,3);
        head[2] = ticket; head[0] = op; head[1] = Math.round(hz || 0);
        if (n) new Int16Array(buf,12,n*2).set(h.subarray(at,at+n*2));
        port.postMessage(buf,[buf]);
      };
      if (nativeWait) {
        nativeWait.then(p => { if (!alive) return; port = p; mode(); });
        try { audio?.suspend(); } catch {}
      }
      function sound(h,at,n) {
        if (nativeWait) { if (!paused && n > 0) send(1,audio?.sampleRate ?? 48000,h,at,n); return; }
        if (!audio || audio.state !== 'running' || n <= 0 || paused) return;
        const now = audio.currentTime;
        // Far ahead (the game ran fast for a moment): drop this one frame only.
        if (queued.size >= 64 || soundAt > now+lead+0.15) return;
        const buffer = audio.createBuffer(2,n,audio.sampleRate*speed);
        const l = buffer.getChannelData(0), r = buffer.getChannelData(1);
        for (let i = 0, k = at; i < n; i++, k += 2) { l[i] = h[k]/32768; r[i] = h[k+1]/32768; }
        const node = audio.createBufferSource();
        node.buffer = buffer;
        node.connect(gain);
        node.onended = () => { queued.delete(node); node.disconnect(); };
        if (soundAt <= now+0.005) {
          if (soundAt) lead = Math.min(0.25,lead+0.03);
          soundAt = now+lead;
        }
        node.start(soundAt);
        queued.add(node);
        soundAt += buffer.duration;
      }

      const canvas = document.createElement('canvas');
      canvas.className = 'arcade-screen';
      canvas.width = 1; canvas.height = 1;
      canvas.tabIndex = -1;
      // Keep what was drawn, so the screen can be read back when paused.
      const realContext = HTMLCanvasElement.prototype.getContext;
      canvas.getContext = (type,attrs) => realContext.call(canvas,type,type === '2d' ? attrs : {...attrs,preserveDrawingBuffer:true});
      host.append(canvas);

      const fail = (why) => {
        if (!alive) return;
        // A C++ exception reaches JS as a bare number: say what MAME itself reported instead.
        const text = typeof why === 'number' ? T("엔진 내부 오류") : String(why?.message ?? why);
        failure = (text+' '+notices().join(' ')).trim().slice(0,300);
        problem = classify(why,text);
        status('failed',{message:T("아케이드 엔진이 멈췄습니다."),detail:failure,problem});
        if (!settled) {
          settled = true;
          // The short message stays as before; .arcade carries the sorted findings for the screen.
          reject(Object.assign(new Error(T("아케이드 엔진을 시작하지 못했습니다. {0}", [failure])),{arcade:problem}));
        }
        close();
      };
      const guard = (f,args) => { if (!alive) return; try { f(...args); } catch (err) { if (err !== 'unwind' && err?.name !== 'ExitStatus') fail(err); } };
      const line = text => { log.push(String(text).slice(0,300)); if (log.length > limits.log) log.shift(); };

      // Stand-ins for page globals (see prepare-arcade-engine.cjs SHADOWS).
      const privateTarget = new EventTarget();
      const win = {
        get innerWidth() { return innerWidth; }, get innerHeight() { return innerHeight; },
        get scrollX() { return scrollX; }, get scrollY() { return scrollY; },
        get pageXOffset() { return scrollX; }, get pageYOffset() { return scrollY; },
        get devicePixelRatio() { return devicePixelRatio; },
        location:Object.freeze({pathname:'/vuvoretro-arcade',href:''}),
        URL,
        // Keyboard and window events go to a private target the page never fires.
        addEventListener:(t,f,o) => privateTarget.addEventListener(t,f,o),
        removeEventListener:(t,f,o) => privateTarget.removeEventListener(t,f,o),
        prompt:() => null,
        jsmame_set_mastervolume:null,jsmame_update_audio_stream:null,jsmame_sample_count:null
      };
      const doc = new Proxy(document,{
        get(t,k) {
          if (k === 'title') return t.title;
          if (k === 'currentScript') return null;
          if (k === 'querySelector') return sel => (sel === '#canvas' ? canvas : null);
          if (k === 'getElementById') return id => (id === 'canvas' ? canvas : null);
          if (k === 'addEventListener') return (type,f,o) => { listeners.push([type,f,o]); t.addEventListener(type,f,o); };
          if (k === 'removeEventListener') return (type,f,o) => t.removeEventListener(type,f,o);
          const v = Reflect.get(t,k,t);
          return typeof v === 'function' ? v.bind(t) : v;
        },
        set(t,k,v) { return k === 'title' ? true : Reflect.set(t,k,v,t); }
      });
      const nav = Object.freeze({languages:navigator.languages,language:navigator.language,userAgent:navigator.userAgent,platform:navigator.platform});
      const later = (f,ms,...args) => {
        if (!alive) return 0;
        const id = setTimeout(() => { timeouts.delete(id); guard(f,args); },ms);
        timeouts.add(id); return id;
      };
      const every = (f,ms,...args) => {
        if (!alive) return 0;
        const id = setInterval(() => guard(f,args),ms);
        intervals.add(id); return id;
      };
      const stopTimeout = id => { clearTimeout(id); timeouts.delete(id); };
      const stopInterval = id => { clearInterval(id); intervals.delete(id); };
      // The glue's own main loop is never scheduled: the session runs frames itself.
      const frameRequest = () => { if (alive && !ready) { ready = true; later(begin,0); } return 0; };
      const noNet = function() { throw new Error(T("아케이드 엔진은 네트워크를 쓰지 않습니다.")); };
      // The glue's own player connects to this context; its output goes through the session gain.
      const shared = audio && new Proxy(audio,{get(t,k) {
        if (k === 'destination') return gain;
        const v = Reflect.get(t,k,t);
        return typeof v === 'function' ? v.bind(t) : v;
      }});
      const SharedAudio = audio ? function() { return shared; } : undefined;

      const Module = {
        canvas,
        arguments:[game.machine,'-rompath','/roms','-window','-nomaximize','-video','soft','-sound','js',
          ...(probe ? ['-nothrottle','-nosleep','-noautoframeskip','-frameskip','10'] : []),
          '-samplerate',String(audio?.sampleRate ?? 48000),'-skip_gameinfo','-noreadconfig','-nowriteconfig',
          '-nvram_directory','/nvram','-cfg_directory','/cfg','-state_directory','/sta'],
        print:line,printErr:line,
        preRun:[() => {
          Module.FS_createPath('/','roms',true,true);
          for (const r of roms) {
            Module.FS_createPath('/roms',r.dir,true,true);
            Module.FS_createDataFile('/roms/'+r.dir,r.name,r.bytes,true,false,false);
          }
          roms.length = 0;
        }],
        instantiateWasm(imports,receive) {
          // MAME holds each game to its own refresh rate by this clock: fast forward makes the clock run
          // twice as fast, so the game's rate doubles exactly. At normal speed it is the real clock.
          for (const group of Object.values(imports)) for (const [k,f] of Object.entries(group)) {
            if (typeof f === 'function' && /^\(?\(\)\s*=>\s*performance\.now\(\)\)?$/.test(String(f))) group[k] = clock;
          }
          WebAssembly.instantiate(e.compiled,imports).then(inst => guard(receive,[inst,e.compiled]),fail);
          return {};
        },
        onAbort:fail,
        onMameExit:() => { status('exited',{}); later(close,0); },
        // MAME stopping before its first frame (missing or unusable files) ends the session.
        onExit:code => { if (!ready) fail(new Error(T("MAME가 시작하지 못하고 끝났습니다 (코드 {0}). {1}", [code, notices().join(' ').slice(0,200)]))); else later(close,0); },
        vuvoAudio:(play,heap) => (p,n) => {
          if (!alive) return;
          const h = heap(), at = p >> 1, end = at + Math.min(n,48000) * 2;
          let peak = 0, sum = 0;
          for (let i = at; i < end; i++) { const v = Math.abs(h[i]); if (v > peak) peak = v; sum += v; }
          audioFrames++; audioCount += end - at; audioSum += sum; if (peak > audioPeak) audioPeak = peak;
          sound(h,at,(end - at) >> 1);
        }
      };

      function begin() {
        if (!alive) return;
        try { Module.pauseMainLoop?.(); } catch {}
        // Every game starts with no key held, whatever an earlier game left.
        try { Module._mame_clear_keys(); } catch {}
        status('running',{machine:game.machine});
        last = performance.now(); loop();
        if (!settled) { settled = true; resolve(session); }
      }
      function step() {
        Module._mame_run_frame();
        frames++;
      }
      function loop() {
        raf = requestAnimationFrame(now => {
          if (!alive) return;
          if (!paused) {
            debt = Math.min(debt + (now - last) / (1000 / 60) * speed,3 * speed);
            // Apply the current inputs before *any* catch-up step. A separate animation
            // callback runs too late. The player may also pause or close on visibility loss.
            try {
              if (debt >= 1) beforeFrame?.(session);
              while (debt >= 1 && alive && !paused) { step(); debt--; }
            } catch (err) { if (err !== 'unwind') return fail(err); }
          }
          last = now;
          if (alive) loop();
        });
      }
      function close() {
        if (!alive) return;
        end();
        alive = false;
        cancelAnimationFrame(raf);
        try { Module._mame_clear_keys?.(); } catch {}
        for (const id of timeouts) clearTimeout(id);
        for (const id of intervals) clearInterval(id);
        timeouts.clear(); intervals.clear();
        for (const [t,f,o] of listeners.splice(0)) document.removeEventListener(t,f,o);
        try { audio?.close(); } catch {}
        canvas.remove();
        keys.clear();
        if (active === claim) active = null;
        if (!settled) { settled = true; reject(new Error(failure ?? T("아케이드 게임을 닫았습니다."))); }
        if (!failure) status('closed',{});
      }
      function outputLevel() {
        if (!meter || !alive) return 0;
        meter.getFloatTimeDomainData(level);
        let peak = 0; for (const v of level) peak = Math.max(peak,Math.abs(v));
        return Math.round(peak * 1000) / 1000;
      }
      function notices() {
        return log.filter(l => /WRONG CHECKSUMS|WRONG LENGTH|NOT FOUND|NO GOOD DUMP|BAD DUMP|required files are missing|might not run correctly/i.test(l));
      }
      // MAME's own file report, sorted: files it did not find, files whose length or checksums
      // differ, and other warnings. Names are text from MAME's log only (bounded), for display.
      function findings() {
        const missing = new Set(), wrong = new Set(), warnings = [];
        for (const l of log) {
          const m = /^\s*([^\r\n]{1,255}?) (NOT FOUND|WRONG LENGTH|WRONG CHECKSUMS)\b/.exec(l);
          if (m) (m[2] === 'NOT FOUND' ? missing : wrong).add(m[1]);
          else if (/NO GOOD DUMP|BAD DUMP|might not run correctly|required files are missing/i.test(l) && warnings.length < 20) warnings.push(l.trim().slice(0,200));
        }
        return Object.freeze({missing:Object.freeze([...missing].slice(0,500)),wrong:Object.freeze([...wrong].slice(0,500)),
          warnings:Object.freeze(warnings)});
      }
      // Why the game stopped, by kind: the user's files (not found / not as expected), a
      // cancel, a start that took too long, memory, or the engine itself. detail keeps the
      // raw report (bounded) for the "자세히" view; nothing in it is ever run or opened.
      function classify(why,text) {
        const f = findings();
        const raw = (text+'\n'+log.slice(-40).join('\n')).slice(0,4000);
        const kind = why?.name === 'AbortError' ? 'cancelled' :
          f.missing.length || log.some(l => /required files are missing/i.test(l)) ? 'missing-files' :
          f.wrong.length && /cannot be run|required files/i.test(raw) ? 'wrong-files' :
          /out of memory|enlarge memory|OOM|Aborted\(OOM\)|memory access out of bounds|RangeError/i.test(raw) ? 'memory' :
          /시간 안에 시작하지/.test(text) ? 'timeout' : 'engine';
        return Object.freeze({kind,...f,detail:raw});
      }
      const live = () => { if (!alive || !ready) throw new Error(T("아케이드 게임이 실행 중이 아닙니다.")); };
      const idBytes = /^[0-9a-f]{64}$/.test(game.id ?? '') ? Uint8Array.from(game.id.match(/../g),h => parseInt(h,16)) : null;

      const session = Object.freeze({
        machine:game.machine,set:game.set,engine:game.engine,bundle:e.info.bundle,id:game.id,canvas,
        get state() { return !alive ? (failure ? 'failed' : 'closed') : !ready ? 'starting' : paused ? 'paused' : 'running'; },
        press(name,down) {
          live();
          const code = controls[name];
          if (code === undefined) throw new Error(T("알 수 없는 조작입니다: {0}", [name]));
          down ? keys.add(name) : keys.delete(name);
          Module._mame_set_key(code,down ? 1 : 0);
        },
        release() { if (alive && ready) { keys.clear(); Module._mame_clear_keys(); } },
        pause() { live(); end(); paused = true; this.release(); status('paused',{}); },
        resume() { live(); if (nativeWait && !ticket) ticket = app.audioBegin(nativeMuted,speed>1); paused = false; last = performance.now(); debt = 0; soundAt = 0; status('running',{machine:game.machine}); },
        // 1, or 2 for fast forward: twice the frames, and their sound twice as fast.
        setSpeed(v) { live(); clockFrom = clock(); clockAt = performance.now(); speed = v; debt = 0; mode(); },
        // Run exact frames while paused (tests, frame advance).
        advance(n = 1) { live(); if (!paused) throw new Error(T("일시정지한 뒤에만 한 장면씩 넘길 수 있습니다.")); for (let i = 0; i < n; i++) step(); },
        // A saved state is MAME's own machine state behind a header naming the exact game
        // (RetroArcade.assemble id: engine, board, set and file contents). It holds no ROM,
        // and restore() takes it back only into that same game.
        async snapshot() {
          live();
          if (!idBytes) throw new Error(T("이 게임은 상태를 저장할 수 없습니다."));
          for (let tries = 0; tries < 30; tries++) {
            const size = Module._mame_state_size();
            if (!(size > 0 && size <= limits.state)) throw new Error(T("이 게임은 상태 저장을 지원하지 않습니다."));
            const ptr = Module._malloc(size);
            if (!ptr) throw new Error(T("상태를 저장할 메모리가 부족합니다."));
            try {
              const r = Module._mame_state_save(ptr,size);
              if (r === 0) {
                const out = new Uint8Array(HEAD + size);
                out.set(MAGIC,0); out.set(idBytes,8); out.set(Module.HEAPU8.subarray(ptr,ptr + size),HEAD);
                return out;
              }
              if (r !== -2) throw new Error(T("상태를 저장하지 못했습니다. ({0})", [r]));
            } finally { Module._free(ptr); }
            await new Promise(r => setTimeout(r,20));
            live(); // closed while waiting: stop here, never touch the engine again
            if (paused) step();
          }
          throw new Error(T("지금은 상태를 저장할 수 없습니다. 잠시 뒤 다시 시도하세요."));
        },
        async restore(saved) {
          live();
          if (!(saved instanceof Uint8Array) || saved.length <= HEAD || saved.length > HEAD + limits.state ||
            MAGIC.some((b,i) => saved[i] !== b)) throw new Error(T("저장한 상태가 올바르지 않습니다."));
          if (!idBytes || idBytes.some((b,i) => saved[8+i] !== b)) throw new Error(T("다른 게임에서 저장한 상태입니다."));
          const bytes = saved.subarray(HEAD);
          if (bytes.length !== Module._mame_state_size()) throw new Error(T("저장한 상태가 이 게임과 맞지 않습니다."));
          for (let tries = 0; tries < 30; tries++) {
            const ptr = Module._malloc(bytes.length);
            if (!ptr) throw new Error(T("상태를 불러올 메모리가 부족합니다."));
            try {
              Module.HEAPU8.set(bytes,ptr);
              const r = Module._mame_state_load(ptr,bytes.length);
              if (r === 0) return;
              if (r !== -2) throw new Error(T("저장한 상태를 이 게임에 불러오지 못했습니다. ({0})", [r]));
            } finally { Module._free(ptr); }
            await new Promise(r => setTimeout(r,20));
            live(); // closed while waiting: stop here, never touch the engine again
            if (paused) step();
          }
          throw new Error(T("지금은 상태를 불러올 수 없습니다. 잠시 뒤 다시 시도하세요."));
        },
        stats() {
          return Object.freeze({frames,width:canvas.width,height:canvas.height,audioFrames,
            audioPeak,audioMean:audioCount ? audioSum / audioCount : 0,
            audioRate:audio?.sampleRate ?? 0,audioState:nativeWait ? (port ? 'native' : 'native-wait') : audio?.state ?? 'none',output:outputLevel(),keys:[...keys]});
        },
        resetAudioStats() { audioFrames = 0; audioPeak = 0; audioSum = 0; audioCount = 0; },
        log() { return log.slice(); },
        // MAME's own findings about the loaded files (wrong checksums, missing files): shown, not hidden.
        notices,findings,
        setVolume(v) {
          if (gain) gain.gain.value = Math.max(0,Math.min(1,Number(v) || 0));
          if (nativeWait) { nativeMuted = !(Number(v) > 0); mode(); }
        },
        resumeAudio() {
          if (nativeWait) { mode(); return Promise.resolve(); }
          return audio?.resume();
        },
        close
      });

      if (signal) {
        if (signal.aborted) return fail(new DOMException(T("취소했습니다."),'AbortError'));
        signal.addEventListener('abort',() => { if (!settled) fail(new DOMException(T("취소했습니다."),'AbortError')); },{once:true});
      }
      status('starting',{machine:game.machine});
      try {
        e.factory.call(undefined,Module,win,doc,nav,undefined,win.location,noNet,noNet,noNet,noNet,undefined,undefined,
          () => null,() => {},later,stopTimeout,every,stopInterval,undefined,frameRequest,() => {},SharedAudio,SharedAudio,
          undefined,undefined,undefined,undefined,undefined,undefined,undefined,line,line,null,null,null);
      } catch (err) { fail(err); }
      // A machine that never reaches its first frame is reported, not waited on forever.
      later(() => { if (!ready) fail(new Error(T("엔진이 시간 안에 시작하지 않았습니다."))); },60000);
    });
  }

  globalThis.RetroMame = Object.freeze({open,loadCatalog,checkCachedEngine,define,part,controls,limits,sha256js,
    // Bundles whose engine is compiled and kept now (at most one).
    get compiled() { return [...engines].filter(([,e]) => e.compiled).map(([k]) => k); },
    get active() { return !!active; }});
})();
