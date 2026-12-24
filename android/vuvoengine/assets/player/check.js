// VuvoRetro Engine check page (GPL-3.0-or-later). The VuvoRetro app asks, for one game in the
// player's folder, whether it reaches a start screen. The service hands the files (vr/check/JOB/N)
// and returns a result and optionally one small picture to the local app only.
(() => {
  'use strict';
  const host = globalThis.VuvoRetroCheckHost;
  const family = s => /^gbc?$/.test(s || '') ? 'gb' : s;
  let catalog = null;
  async function filesOf(job,request,signal) {
    const files = new Array(request.files.length);
    let next = 0;
    const read = async () => {
      while (next < files.length) {
        const i = next++;
        const r = await fetch('../vr/check/'+job+'/'+i,{signal,cache:'no-store'});
        if (!r.ok) throw Object.assign(new Error('file'),{reason:'unavailable'});
        files[i] = new File([await r.blob()],String(request.files[i].name || 'game'));
      }
    };
    await Promise.all(Array.from({length:Math.min(4,files.length)},read));
    return files;
  }
  async function arcadeOf(files,request,io) {
    catalog ??= RetroArcade.catalog(await RetroMame.loadCatalog({base:'data/',signal:io.signal,onProgress() {}}));
    const found = await RetroArcade.inspect(files,catalog,{signal:io.signal});
    const ready = found.flatMap(x => x.choices ?? [x]).filter(x => x.status === 'ready');
    return ready.find(x => request.set && x.set === request.set) ?? ready[0] ?? null;
  }
  async function cartOf(files,request,io) {
    let file = files[0];
    if (request.member > 0) {
      const member = (await RetroArchives.list(file,io))[request.member - 1];
      if (!member) return null;
      file = await RetroArchives.unpack(member,io);
    }
    const entries = await RetroCarts.scan(file,{...io,bundle:request.bundle === true});
    return entries.find(e => e.kind === 'cartridge' && e.system === request.system &&
      request.offset >= 0 && e.offset === request.offset) ??
      entries.find(e => e.kind === 'cartridge' && family(e.system) === family(request.system)) ?? null;
  }
  async function check(job,request,signal) {
    const io = {signal,onProgress() {}};
    const t0 = performance.now();
    if (['psx','dos'].includes(request.system)) {
      const dos = request.system === 'dos';
      const disc = await RetroDiscGame.entry(request.files,dos ? request.title : '',(part,n) => fetch('../vr/'+part+'/'+job+'/'+n,{signal,cache:'no-store'}),request.system);
      times.read = Math.round(performance.now() - t0);
      if (dos || request.shot) return shoot(job,disc,signal,request.shot,request.retry);
      return RetroBootCheck.cart(await RetroCarts.read(disc,{signal}),disc,{signal});
    }
    const files = await filesOf(job,request,signal);
    times.read = Math.round(performance.now() - t0);
    if (RetroComputers.has(request.system)) return shoot(job,await RetroDiscGame.computer(files,request,io),signal,request.shot,request.retry);
    if (request.system === 'arcade') {
      const result = await arcadeOf(files,request,io);
      if (!result) return {ok:false,reason:'digest'};
      const game = await RetroArcade.assemble(result,{signal});
      if (!request.shot) return RetroBootCheck.arcade(game,{signal});
      const camera=RetroScenes.camera();
      let frames=0;
      const boot = await RetroProbe.boot(game,{signal,onFrame:v => {
        ++frames;
        if (score(v)>.82) camera.add(v,frames/60);
      }});
      const best=camera.best();
      if (boot.ok && best) sendFrame(job,best);
      return boot;
    }
    const entry = await cartOf(files,request,io);
    if (!entry || entry.requiresConfirmation) return {ok:false,reason:'header'};
    if (request.shot) return shoot(job,entry,signal,true,request.retry);
    const cart = await RetroCarts.read(entry,{signal});
    return RetroBootCheck.cart(cart,entry,{signal});
  }
  // Only a picture job may send a frame. No save or sound leaves this check page.
  async function shoot(job,entry,signal,picture,retry) {
    const system = entry.system, computer = RetroComputers.has(system);
    const dos = system === 'dos', apple = system === 'apple2', psx = system === 'psx';
    const disk = dos || computer && RetroDiscGame.onDisk();
    if (computer) RetroDiscGame.checking(true);
    let core;
    const cancel = () => core?.close();
    const begin = performance.now();
    try {
      if (signal.aborted) throw new DOMException('','AbortError');
      core = await RetroEngines.takeCartridge(await RetroCarts.read(entry,{signal}),entry,{signal});
      times.open = Math.round(performance.now()-begin);
      signal.addEventListener('abort',cancel,{once:true});
      const start = performance.now();
      const limit = picture ? (retry ? (dos ? 9600 : apple ? 16000 : psx ? 24000 : 11000) : apple ? 7800 : computer ? 2400 : psx ? 12000 : 5500) : 45000;
      const end = (retry ? 2 : 1) * (disk ? 2700 : computer ? 1500 : psx ? 2400 : 480);
      const presses = (dos ? [52,51,1,52,34] : [69,39,12,69,32]).map(k => {
        const b = new Uint8Array(13); b[k >> 3] = 1 << (k & 7); return b;
      });
      const camera=picture ? RetroScenes.camera() : null;
      let frame = 0, press = 0, best = null, most = 0, good = 0;
      while (frame < end && performance.now()-start < limit) {
        if (signal.aborted) throw new DOMException('','AbortError');
        let v;
        if (computer) {
          const touch = (picture || most < 3) && frame >= (dos ? 180 : 420) && frame % (picture ? 300 : 120) === 60;
          if (touch) await core.frame(0,{skip:7,keys:presses[press++ % presses.length]});
          v = await core.frame(0,{skip:touch ? 51 : 59});
          frame += 60;
          if (frame < (apple ? 420 : dos ? 120 : 240) || v.menu) continue;
        } else {
          v = await core.frame(frame > 120 && frame%180 < 5 ? 8 : 0);
          if (++frame < 48 || frame%12) continue;
        }
        const value = score(v);
        if (picture) {
          if (value>=.82) camera.add(v,frame/60);
          continue;
        }
        if (value > most) { most = value; best = v; }
        if (value >= 3 && ++good >= (computer ? 2 : 4)) break;
      }
      if (picture) { best=camera.best(); most=best ? score(best) : 0; }
      times.run = Math.round(performance.now()-start);
      if (signal.aborted) throw new DOMException('','AbortError');
      if (!best || most < (picture ? 0.82 : disk ? 0.6 : 0.2)) return {ok:false,reason:'screen',frames:frame};
      if (picture) sendFrame(job,best);
      return {ok:true,frames:frame};
    } finally {
      signal.removeEventListener('abort',cancel);
      core?.close();
      if (computer) RetroDiscGame.checking(false);
    }
  }
  function sendFrame(job,best) {
    const begin = performance.now();
    const c = document.createElement('canvas'), out = document.createElement('canvas');
    c.width = best.width; c.height = best.height;
    c.getContext('2d').putImageData(new ImageData(best.rgba,best.width,best.height),0,0);
    const aspect = best.aspect || best.width/best.height;
    // A hard 16 KiB ceiling, including noisy high-colour screens. Keep the original screen ratio.
    for (let edge = 320; edge >= 48; edge = Math.floor(edge*.76)) {
      out.width = Math.max(1,Math.round(edge*Math.min(1,aspect)));
      out.height = Math.max(1,Math.round(edge/Math.max(1,aspect)));
      const pen = out.getContext('2d');
      pen.imageSmoothingEnabled = edge < 180;
      pen.drawImage(c,0,0,out.width,out.height);
      const data = out.toDataURL('image/png').split(',')[1];
      if (data && data.length <= 21844) {
        times.encode = Math.round(performance.now()-begin);
        host.picture?.(job,data);
        return;
      }
    }
  }
  // Discount sparse text prompts and reject single-colour or near-black startup screens.
  function score({width,height,rgba}) {
    const count = new Map();
    let n = 0, max = 0, light = 0;
    for (let i = 0; i < width*height*4; i += 20) {
      const rgb = (rgba[i]>>3)<<10 | (rgba[i+1]>>3)<<5 | (rgba[i+2]>>3);
      const v = (count.get(rgb)||0)+1;
      count.set(rgb,v); max = Math.max(max,v); n++;
      if (rgba[i]+rgba[i+1]+rgba[i+2] > 96) light++;
    }
    if (light < n*.04 || max > n*.96) return 0;
    const seen = [...count.values()].filter(v => v > n/600).length;
    return (1-max/n)*Math.min(seen,16);
  }
  let busy = false, times = {}, running = null;
  // The VuvoRetro app opens a game: stop the check now (the game needs the device).
  function cancel() { running?.abort(); }
  async function run(job,text) {
    if (busy) return host.done(job,JSON.stringify({ok:false,reason:'busy'}));
    busy = true;
    times = {};
    const begin = performance.now();
    const ctrl = running = new AbortController();
    let late = false;
    const timer = setTimeout(() => { late = true; ctrl.abort(); },80000);
    let answer;
    try {
      const request = JSON.parse(text);
      if (request.version !== 1 || !Array.isArray(request.files) || !request.files.length) throw new Error('request');
      answer = await check(job,request,ctrl.signal);
    } catch (e) {
      answer = {ok:false,reason:ctrl.signal.aborted ? (late ? 'timeout' : 'busy') : e.reason || 'engine'};
    } finally {
      clearTimeout(timer);
      busy = false;
      running = null;
    }
    const reason = answer?.ok ? undefined : String(answer?.reason || 'engine').replace(/[^a-z-]/g,'').slice(0,24);
    host.done(job,JSON.stringify({ok:!!answer?.ok,reason,frames:answer?.frames | 0,...times,total:Math.round(performance.now() - begin)}));
  }
  globalThis.VuvoRetroCheckPage = Object.freeze({run,cancel});
  const ready = !!(globalThis.RetroCarts && globalThis.RetroBootCheck && globalThis.RetroEngines?.inspect('gba')?.available);
  host?.ready(ready);
})();
