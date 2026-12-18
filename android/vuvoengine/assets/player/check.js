// VuvoRetro Engine check page (GPL-3.0-or-later). The VuvoRetro app asks, for one game in the
// player's folder, whether it reaches a start screen. The service hands the files (vr/check/JOB/N)
// and this page answers {ok, reason, frames} only: no picture, name or game data leaves the page.
(() => {
  'use strict';
  const host = globalThis.VuvoRetroCheckHost;
  const family = s => /^gbc?$/.test(s || '') ? 'gb' : s;
  let catalog = null;
  async function filesOf(job,request,signal) {
    const files = [];
    for (let i = 0; i < request.files.length; i++) {
      const r = await fetch('../vr/check/'+job+'/'+i,{signal,cache:'no-store'});
      if (!r.ok) throw Object.assign(new Error('file'),{reason:'unavailable'});
      files.push(new File([await r.blob()],String(request.files[i].name || 'game')));
    }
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
    const files = await filesOf(job,request,signal);
    times.read = Math.round(performance.now() - t0);
    if (request.system === 'arcade') {
      const result = await arcadeOf(files,request,io);
      if (!result) return {ok:false,reason:'digest'};
      const game = await RetroArcade.assemble(result,{signal});
      return RetroBootCheck.arcade(game,{signal});
    }
    const entry = await cartOf(files,request,io);
    if (!entry || entry.requiresConfirmation) return {ok:false,reason:'header'};
    const cart = await RetroCarts.read(entry,{signal});
    return RetroBootCheck.cart(cart,entry,{signal});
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
    host.done(job,JSON.stringify({ok:!!answer?.ok,reason,frames:answer?.frames | 0,read:times.read | 0,total:Math.round(performance.now() - begin)}));
  }
  globalThis.VuvoRetroCheckPage = Object.freeze({run,cancel});
  const ready = !!(globalThis.RetroCarts && globalThis.RetroBootCheck && globalThis.RetroEngines?.inspect('gba')?.available);
  host?.ready(ready);
})();
