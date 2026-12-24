  // Engines whose core runs in the app (NativeCore.java) when the app offers it. SNES keeps its
  // engine id, version and save format, only its Worker talks to the app instead of WebAssembly;
  // Mega Drive and PC Engine exist only this way. The check page (check.html) has its own app object.
  // Loaded after engines.js and before runtime.js, which registers the WebAssembly bsnes.
  const engines = globalThis.RetroEngines, app = globalThis.VuvoRetroEngine ?? globalThis.VuvoRetroCheckHost;
  const here = kind => { try { return !!(engines && app?.coreNative?.(kind)); } catch { return false; } };
  const queue = [];
  addEventListener('message',e => {
    if (e.data !== 'vuvo-core-port' || !e.ports?.[0]) return;
    const give = queue.shift();
    if (give) give(e.ports[0]); else e.ports[0].close();
  });
  const worker = (id,kind) => Object.assign(() => {
    const url = URL.createObjectURL(new Blob([globalThis.VuvoI18n?.workerPrelude?.()||'const T=(k,a)=>k.replace(/\{(\d+)\}/g,(m,i)=>a?.[i]??"");',sources[id]],{type:'text/javascript'}));
    let w;
    try { w = new Worker(url); } finally { URL.revokeObjectURL(url); }
    const image = globalThis.RetroDiscGame?.image(id);
    if (image) w.postMessage({op:'image',image,files:globalThis.RetroDiscGame.takeFiles()});
    queue.push(port => w.postMessage({op:'port',port},[port]));
    const post=w.postMessage.bind(w);
    w.postMessage=(message,...args)=>{
      if(message?.op==='frame' && id!=='melonds' && globalThis.VuvoPads)
        message={...message,pads:VuvoPads.report()};
      if(message?.op==='frame' && id==='applewin')
        message={...message,apple:globalThis.VuvoApplePrefs||0};
      return post(message,...args)
    };
    app.corePort(kind);
    return w;
  },{single:true});
  if (engines?.inspect('nds')?.engine.id === 'melonds' && here('nds'))
    engines.register('melonds',engines.inspect('nds').engine.version,worker('melonds','cores'));
  if (here('cores')) for (const [id,version] of cores) engines.register(id,version,worker(id,'cores'));
  if (here('snes')) globalThis.RetroEngines = Object.freeze({...engines,
    register(id,version,make) { return engines.register(id,version,id === 'bsnes' ? worker(id,'snes') : make); }});
