'use strict';
// Random fingers on assets/player/play.html: after every step the buttons the game reads must be the
// ones under the fingers. node tests/touch-page.cjs <system> <game file> [steps] [seed] [portrait|landscape]
const fs = require('fs'), path = require('path');
const pw = require(process.env.PLAYWRIGHT || 'playwright');
const [system, game, steps = '1500', seed0 = '1', view = 'portrait'] = process.argv.slice(2);
const ROOT = 'https://appassets.androidplatform.net/', player = path.join(__dirname, '..', 'assets', 'player');
const mime = n => n.endsWith('.js') ? 'application/javascript' : n.endsWith('.css') ? 'text/css' : n.endsWith('.html') ? 'text/html' : 'application/octet-stream';
let seed = +seed0; const rnd = () => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0, (seed >>> 8) / 0x1000000);
(async () => {
  const b = await pw.chromium.launch({headless: true, executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    args: ['--autoplay-policy=no-user-gesture-required']});
  const size = view === 'portrait' ? {width: 412, height: 900} : {width: 900, height: 412};
  const context = await b.newContext({viewport: size, hasTouch: true, isMobile: true, deviceScaleFactor: 2});
  const page = await context.newPage(), errors = [];
  page.on('pageerror', e => errors.push(String(e.message).slice(0, 200)));
  await page.route('**/*', route => {
    const url = route.request().url(); if (!url.startsWith(ROOT)) return route.abort();
    const p = url.slice(ROOT.length);
    if (p === 'vr/request.json') return route.fulfill({contentType: 'application/json', body: JSON.stringify(
      {version: 1, system, title: 'test', entry: 0, member: 0, files: [{name: path.basename(game), size: fs.statSync(game).size}]})});
    if (p === 'vr/file/0') return route.fulfill({contentType: 'application/octet-stream', body: fs.readFileSync(game)});
    const f = path.join(player, p.replace(/^player\//, ''));
    if (!p.startsWith('player/') || !fs.existsSync(f)) return route.fulfill({status: 403, body: ''});
    return route.fulfill({contentType: mime(f), body: fs.readFileSync(f)});
  });
  await page.addInitScript(() => {
    window.VuvoRetroEngine = {close() {}, haptic() {}}; window.__log = []; window.__mask = null; window.__reads = 0;
    let real; Object.defineProperty(window, 'RetroInput', {configurable: true, get: () => real, set(v) {
      real = Object.freeze({...v, attach: (...a) => { const i = v.attach(...a); return {...i, sample() { window.__reads++; return window.__mask = i.sample(); }}; }});
    }});
    for (const t of ['pointerdown', 'pointerup', 'pointercancel', 'touchcancel', 'lostpointercapture', 'scroll', 'contextmenu'])
      addEventListener(t, e => { window.__log.push(t + (e.pointerId !== undefined ? '#' + e.pointerId : '')); if (window.__log.length > 40) window.__log.shift(); }, true);
  });
  await page.goto(ROOT + 'player/play.html');
  await page.waitForFunction(() => window.__reads > 30, null, {timeout: 60000});
  const spots = await page.evaluate(() => { const o = {}; for (const [n, q] of [['pad', '[data-dpad]'], ['A', '[data-key=A]'], ['B', '[data-key=B]'], ['face', '.actions']]) {
    const r = document.querySelector(q).getBoundingClientRect(); o[n] = {x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height}; }
    o.keys = {...RetroEngines.keys}; return o; });
  const cdp = await context.newCDPSession(page), K = spots.keys, fingers = new Map();
  // touchEnd lists the finger that lifts, the others list every finger that is down.
  const send = (type, gone) => cdp.send('Input.dispatchTouchEvent', {type, touchPoints: (gone ? [gone] : [...fingers.values()]).map(f => ({x: f.x, y: f.y, id: f.id, radiusX: 12, radiusY: 12, force: 1}))});
  // Waits for the game to read the controls twice after the last event.
  const read = async () => { const n = await page.evaluate(() => window.__reads); await page.waitForFunction(v => window.__reads > v + 1, n, {timeout: 10000, polling: 'raf'}); return page.evaluate(() => ({mask: window.__mask, sheet: document.querySelector('dialog').open, stopped: !document.getElementById('stopped').hidden})); };
  const wantPad = f => { const dx = f.x - spots.pad.x, dy = f.y - spots.pad.y, d = Math.hypot(dx, dy); if (d < 2) return null;
    return (dx / d < -.42 ? K.Left : dx / d > .42 ? K.Right : 0) | (dy / d < -.42 ? K.Up : dy / d > .42 ? K.Down : 0); };
  let next = 0, bad = 0, checks = 0; const story = [], failures = [];
  const down = (kind, x, y) => { const id = next++ % 10; if (fingers.has(id)) return null; fingers.set(id, {id, kind, x, y}); return id; };
  const ofKind = k => [...fingers.values()].find(f => f.kind === k);
  for (let i = 0; i < +steps; i++) {
    const pad = ofKind('pad'), right = ofKind('right'), other = ofKind('other'), p = rnd();
    if (p < .3) {
      if (!pad) { const a = rnd() * 6.283, r = spots.pad.w * (.1 + rnd() * .36); down('pad', spots.pad.x + Math.cos(a) * r, spots.pad.y + Math.sin(a) * r); story.push('pad+'); await send('touchStart'); }
      else { fingers.delete(pad.id); story.push('pad-'); await send('touchEnd', pad); }
    } else if (p < .5) {
      if (!right) { const t = rnd() < .5 ? spots.A : spots.B, off = rnd() < .3 ? t.w * .6 : t.w * .2; down('right', t.x + (rnd() - .5) * 2 * off, t.y + (rnd() - .5) * 2 * off); story.push('right+'); await send('touchStart'); }
      else { fingers.delete(right.id); story.push('right-'); await send('touchEnd', right); }
    } else if (p < .56) {
      // A palm or a stray finger somewhere on the picture or between the buttons.
      if (!other) { down('other', size.width * (.35 + rnd() * .3), size.height * (view === 'portrait' ? .1 + rnd() * .3 : .15 + rnd() * .8)); story.push('other+'); await send('touchStart'); }
      else { fingers.delete(other.id); story.push('other-'); await send('touchEnd', other); }
    } else {
      const f = pad && rnd() < .7 ? pad : right || other || pad; if (!f) continue;
      const reach = rnd() < .2 ? 160 : 40;
      for (let k = 0; k < 3; k++) { f.x = Math.max(1, Math.min(size.width - 2, f.x + (rnd() - .5) * reach)); f.y = Math.max(1, Math.min(size.height - 2, f.y + (rnd() - .5) * reach)); await send('touchMove'); }
      story.push(f.kind + '~');
    }
    if (story.length > 14) story.shift();
    const r = await read(); if (r.sheet || r.stopped) { console.log('the game stopped at step ' + i); break; }
    const now = ofKind('pad'), dirs = r.mask & (K.Up | K.Down | K.Left | K.Right), want = now ? wantPad(now) : 0; checks++;
    if (want !== null && dirs !== want) { bad++; if (failures.length < 4) failures.push({step: i, want, dirs, story: story.join(' '), events: (await page.evaluate(() => window.__log.slice(-14))).join(' ')});
      if (bad > 60) break; }
  }
  console.log(JSON.stringify({system, view, seed: seed0, checks, bad, failures, errors}, null, failures.length ? 1 : 0));
  await b.close(); process.exit(bad || errors.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
