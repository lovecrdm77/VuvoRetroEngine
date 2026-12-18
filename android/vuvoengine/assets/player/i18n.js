// VuvoRetro interface languages (2026-12-18, owner: the whole app in 8 languages).
// The code keeps its Korean sentences as keys: T("게임 {0}개", [n]) looks the sentence up in
// i18n-strings.js for the phone's language and fills the numbered holes. {0:one|other} picks a
// singular or plural word by the number in hole 0. Unknown sentences fall back to Korean.
(() => {
  'use strict';
  const LANGS = ['en', 'ja', 'es', 'pt', 'fr', 'de', 'zh', 'ko'];
  const asked = String((globalThis.navigator?.languages || [])[0] || globalThis.navigator?.language || 'en').toLowerCase();
  const lang = LANGS.find(l => asked === l || asked.startsWith(l + '-')) || 'en';
  const data = globalThis.VuvoStrings;
  const table = new Map();
  if (lang !== 'ko' && data?.keys && data[lang]) data.keys.forEach((k, i) => { if (data[lang][i]) table.set(k, data[lang][i]); });
  const one = n => lang === 'fr' || lang === 'pt' ? Math.abs(n) < 2 : Math.abs(n) === 1;
  const num = v => typeof v === 'number' ? v : Number(String(v).replace(/[^\d.-]/g, ''));
  function T(key, args) {
    const text = table.get(key) ?? key;
    if (!args && !text.includes('{')) return text;
    return text.replace(/\{\{(\d+)\}\}|\{(\d+)(?::([^|{}]*)\|([^{}]*))?\}/g, (m, lit, i, single, plural) => {
      if (lit != null) return '{' + lit + '}';
      if (single != null) return one(num(args?.[i])) ? single : plural;
      const v = args?.[i];
      return v == null ? '' : String(v);
    });
  }
  // The same lookup inside a Worker built from source: only this language's sentences go along.
  function workerPrelude() {
    const pairs = lang === 'ko' ? [] : [...table];
    return 'const T=(()=>{const table=new Map(' + JSON.stringify(pairs) + '),lang=' + JSON.stringify(lang) + ';' +
      'const one=' + one.toString() + ',num=' + num.toString() + ';return ' + T.toString() + ';})();';
  }
  // Fixed page text (index.html and friends): text and labels written in Korean.
  function page(root) {
    if (lang === 'ko' || !root) return;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const korean = /[가-힣]/;
    for (let n; (n = walker.nextNode());) {
      const raw = n.nodeValue, key = raw.trim();
      if (key && korean.test(key) && table.has(key)) n.nodeValue = raw.replace(key, table.get(key));
    }
    for (const el of root.querySelectorAll('[aria-label],[title],[placeholder],[alt]'))
      for (const a of ['aria-label', 'title', 'placeholder', 'alt']) {
        const v = el.getAttribute(a);
        if (v && korean.test(v) && table.has(v)) el.setAttribute(a, table.get(v));
      }
  }
  // Messages made where T cannot reach (the engines' own workers report errors in Korean, 2026-12-19):
  // any Korean text that appears later is translated when the whole text or each of its sentences is
  // a known sentence. Text that is not known stays as it is.
  const korean = /[가-힣]/;
  function late(raw) {
    const key = raw.trim();
    if (table.has(key)) return raw.replace(key, table.get(key));
    let changed = false;
    const out = raw.split(/(?<=[.!?:])(\s+)/).map(part => {
      const k = part.trim();
      if (k && korean.test(k) && table.has(k)) { changed = true; return part.replace(k, table.get(k)); }
      return part;
    }).join('');
    return changed ? out : raw;
  }
  function watch() {
    if (lang === 'ko' || !globalThis.MutationObserver) return;
    const fix = n => { if (n.nodeValue && korean.test(n.nodeValue)) { const v = late(n.nodeValue); if (v !== n.nodeValue) n.nodeValue = v; } };
    new MutationObserver(list => {
      for (const m of list) {
        if (m.type === 'characterData') fix(m.target);
        else for (const n of m.addedNodes) {
          if (n.nodeType === 3) fix(n);
          else if (n.nodeType === 1 && korean.test(n.textContent || '')) {
            const w = document.createTreeWalker(n, NodeFilter.SHOW_TEXT);
            for (let t; (t = w.nextNode());) fix(t);
          }
        }
      }
    }).observe(document.body, {childList: true, subtree: true, characterData: true});
  }
  globalThis.T = T;
  globalThis.VuvoI18n = Object.freeze({lang, locale: globalThis.navigator?.language || lang, T, workerPrelude, page});
  if (globalThis.document?.documentElement) {
    document.documentElement.lang = lang === 'zh' ? 'zh-Hans' : lang;
    const start = () => { page(document.documentElement); watch(); };
    if (document.body) start();
    else addEventListener('DOMContentLoaded', start, {once: true});
  }
})();
