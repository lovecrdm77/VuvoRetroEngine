  // SNES games run on bsnes inside the app (NativeSnes.java) when the app offers it: the engine
  // keeps its id, version and save format, only its Worker talks to the app instead of WebAssembly.
  // Loaded after engines.js and before runtime.js, which registers the WebAssembly bsnes.
  const engines = globalThis.RetroEngines, app = globalThis.VuvoRetroEngine;
  let native = false;
  try { native = !!(engines && app?.snesNative?.()); } catch {}
  if (!native) return;
  const queue = [];
  addEventListener('message',e => {
    if (e.data !== 'vuvo-snes-port' || !e.ports?.[0]) return;
    const give = queue.shift();
    if (give) give(e.ports[0]); else e.ports[0].close();
  });
  function worker() {
    const url = URL.createObjectURL(new Blob([globalThis.VuvoI18n?.workerPrelude?.()||'const T=(k,a)=>k.replace(/\{(\d+)\}/g,(m,i)=>a?.[i]??"");',source],{type:'text/javascript'}));
    let w;
    try { w = new Worker(url); } finally { URL.revokeObjectURL(url); }
    queue.push(port => w.postMessage({op:'port',port},[port]));
    app.snesPort();
    return w;
  }
  globalThis.RetroEngines = Object.freeze({...engines,
    register(id,version,make) { return engines.register(id,version,id === 'bsnes' ? worker : make); }});
