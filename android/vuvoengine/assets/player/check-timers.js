// VuvoRetro Engine check page (GPL-3.0-or-later): timers for a page that is never on screen.
// The check service's WebView is not attached to a window, so the page counts as hidden and the
// browser would slow its timers to about one per second. Here timers are kept by a small worker
// (worker timers are not slowed) and zero delays run on a message channel.
// This page shows no text, so it carries no translations; the shared files still call T() while they
// load (without it the ZIP, arcade and Nintendo DS readers were missing here and good games failed).
globalThis.T ??= (text,values) => String(text).replace(/\{(\d+)\}/g,(m,i) => values?.[i] ?? '');
(() => {
  'use strict';
  const nativeSet = globalThis.setTimeout.bind(globalThis), nativeClear = globalThis.clearTimeout.bind(globalThis);
  let worker;
  try {
    const source = 'const t=new Map();onmessage=({data:[id,ms]})=>{if(ms<0){clearTimeout(t.get(id));t.delete(id);return;}' +
      't.set(id,setTimeout(()=>{t.delete(id);postMessage(id);},ms));};';
    worker = new Worker(URL.createObjectURL(new Blob([source],{type:'text/javascript'})));
  } catch { return; }  // keep the browser's own timers
  const waiting = new Map(), soon = [], channel = new MessageChannel();
  let next = 1;
  const fire = id => {
    const job = waiting.get(id);
    if (!job) return;
    waiting.delete(id);
    job.f(...job.args);
  };
  channel.port1.onmessage = () => fire(soon.shift());
  worker.onmessage = ({data}) => fire(data);
  globalThis.setTimeout = (f,ms = 0,...args) => {
    if (typeof f !== 'function') return nativeSet(f,ms,...args);
    const id = next++;
    waiting.set(id,{f,args});
    ms = Math.max(0,+ms || 0);
    if (ms < 1) { soon.push(id); channel.port2.postMessage(0); }
    else worker.postMessage([id,ms]);
    return id;
  };
  globalThis.clearTimeout = id => {
    if (waiting.delete(id)) worker.postMessage([id,-1]);
    else nativeClear(id);
  };
})();
