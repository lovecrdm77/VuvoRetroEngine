'use strict';
// Desktop check of the PSP play page (web/psp-native.js in play.html) against a pretend PPSSPP, in headless Edge.
// node tests/psp-page.cjs [screenshot folder]   Files in web/ win over assets/player, so it runs before a sync too.
const fs = require('fs'), path = require('path'), assert = require('assert');
const pw = require(process.env.PLAYWRIGHT || 'playwright');
const shots = process.argv[2];
const ROOT = 'https://appassets.androidplatform.net/';
const dirs = [path.join(__dirname, '..', 'web'), path.join(__dirname, '..', 'assets', 'player')];
const mime = n => n.endsWith('.js') ? 'application/javascript' : n.endsWith('.css') ? 'text/css' : n.endsWith('.html') ? 'text/html' : 'application/octet-stream';
// The app side: what PspActivity and VuvoPsp.cpp do, in small.
function pretend(setup) {
  const t = window.__psp = {phase: 'boot', boots: 0, paused: false, restoreFailed: false, menu: false, error: '', quality: 2, skip: false,
    effect: 'smooth', slots: setup.slots || {}, log: [], inputs: [], places: [], keep: false, closed: false, answers: {}, next: 0, ...setup.state};
  const boot = resume => setTimeout(() => {
    if (setup.fail) { t.phase = 'error'; t.error = 'bad file'; return; }
    t.boots++; t.paused = true; t.phase = 'ready';
    if (resume && t.slots.auto) { t.log.push('autoload'); t.restoreFailed = !!setup.badAuto; }
  }, 300);
  boot(true);
  const done = (id, a) => setTimeout(() => { t.answers[id] = a; }, 30);
  const run = (what, value) => {
    const id = ++t.next; t.answers[id] = ''; t.log.push(what + (value ? ':' + value : ''));
    if (what === 'pause') t.paused = true;
    if (what === 'resume') t.paused = false;
    if (what === 'reset') { t.phase = 'boot'; boot(false); }
    if (what === 'quality') t.quality = +value;
    if (what === 'skip') t.skip = value === '1';
    if (what === 'effect') t.effect = value;
    if (what === 'save') t.slots[value] = Date.now();
    done(id, what === 'load' && !t.slots[value] ? 'no:empty' : 'ok');
    return id;
  };
  window.VuvoRetroEngine = {psp: () => true, coreNative: () => false, audioNative: () => false, haptic() {}, close() { t.closed = true; },
    pspState: () => { const {phase, boots, paused, restoreFailed, menu, error, quality, skip, effect} = t; t.menu = false;
      return JSON.stringify({phase, boots, paused, restoreFailed, menu, error, prefix: 'TEST00001_1.00', quality, skip, effect}); },
    pspSlots: () => JSON.stringify(t.slots), pspAsk: (w, v) => run(w, v), pspSlot: (w, s) => run(w, s),
    pspAnswer: id => { const a = t.answers[id]; if (a) delete t.answers[id]; return a === undefined ? 'no:' : a; },
    pspKeepAuto: k => { t.keep = k; }, pspInput: (m, x, y) => t.inputs.push([m, x, y]), pspPlace: (x, y, s) => t.places.push([x, y, s])};
}
(async () => {
  const b = await pw.chromium.launch({headless: true, executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'});
  async function open(setup = {}, size = {width: 412, height: 915}) {
    const ctx = await b.newContext({viewport: size, hasTouch: true, isMobile: true, locale: setup.locale || 'ko-KR'});
    const page = await ctx.newPage();
    page.errors = [];
    page.on('pageerror', e => page.errors.push(e.message));
    page.on('console', m => { if (m.type() === 'error') page.errors.push(m.text()); });
    await page.route('**/*', route => {
      const p = route.request().url().slice(ROOT.length);
      if (p === 'vr/request.json') return route.fulfill({contentType: 'application/json', body: JSON.stringify(
        {version: 1, system: 'psp', title: 'Own Test', entry: 0, member: 0, files: [{name: 'own.iso', size: 1}]})});
      const f = dirs.map(d => path.join(d, p.replace(/^player\//, ''))).find(x => fs.existsSync(x));
      return f ? route.fulfill({contentType: mime(f), body: fs.readFileSync(f)}) : route.fulfill({status: 403, body: ''});
    });
    await page.addInitScript(pretend, setup);
    await page.goto(ROOT + 'player/play.html');
    page.t = () => page.evaluate(() => window.__psp);
    return page;
  }
  const playing = page => page.waitForFunction(() => !document.getElementById('console').hidden && document.getElementById('stopped').hidden && !document.getElementById('launch'), null, {timeout: 8000});
  const shot = (page, name) => shots && page.screenshot({path: path.join(shots, name + '.png')});
  const out = {};
  // The settings are RetroChoices pickers: a button with its value, and a list in the dialog.
  const picker = (page, label) => page.locator('#content .picker[aria-label^="' + label + ' ·"]');
  const pick = async (page, label, value) => { await picker(page, label).click(); await page.locator('.pickList:not([hidden]) [role=option][value="' + value + '"]').click(); };

  // 1. First play, upright: opens, plays, the picture's place is told, buttons and stick reach the game.
  let page = await open();
  await playing(page);
  let t = await page.t();
  assert.equal(t.paused, false);
  const box = await page.locator('#display').boundingBox();
  const [x, y, s] = t.places.at(-1);
  assert(Math.abs(x - 0.5) < 0.01 && Math.abs(y * 915 - (box.y + box.height / 2)) < 2 && Math.abs(s - 1) < 0.01, JSON.stringify(t.places.at(-1)));
  assert(Math.abs(box.width / box.height - 480 / 272) < 0.02, 'picture shape ' + JSON.stringify(box));
  const centre = async q => { const r = await page.locator(q).boundingBox(); return [r.x + r.width / 2, r.y + r.height / 2, r]; };
  const press = async (px, py, mx, my) => {
    const c = await page.context().newCDPSession(page);
    await c.send('Input.dispatchTouchEvent', {type: 'touchStart', touchPoints: [{x: px, y: py}]});
    if (mx !== undefined) await c.send('Input.dispatchTouchEvent', {type: 'touchMove', touchPoints: [{x: mx, y: my}]});
    await page.waitForTimeout(120);
    await c.send('Input.dispatchTouchEvent', {type: 'touchEnd', touchPoints: []});
    await page.waitForTimeout(120);
  };
  const [ax, ay] = await centre('[data-key=A]');
  await press(ax, ay);
  t = await page.t();
  assert(t.inputs.some(i => i[0] === 1), 'circle');
  assert.equal(t.inputs.at(-1)[0], 0);
  const [sx, sy, sr] = await centre('#stick');
  await press(sx, sy, sx + sr.width / 2, sy);
  t = await page.t();
  assert(t.inputs.some(i => i[0] === 0 && i[1] > 0.95 && Math.abs(i[2]) < 0.05), 'stick right');
  assert.deepEqual(t.inputs.at(-1), [0, 0, 0]);
  await shot(page, 'psp-portrait');
  // Nothing overlaps the buttons, and the labels are the PSP's.
  assert.deepEqual(await page.$$eval('.actions [data-key]', els => els.map(e => e.textContent).sort()), ['×', '○', '△', '□'].sort());

  // 2. The menu: the same sheet, with the PSP's own section. Back closes it, then saves and leaves.
  await page.click('#menu');
  await page.waitForSelector('#sheet[open] .picker');
  t = await page.t();
  assert.equal(t.paused, true);
  assert(t.slots.auto, 'continue save on pause');
  const heads = await page.$$eval('#content h3', els => els.map(e => e.textContent));
  out.heads = heads;
  assert.equal(heads.length, 4);
  await shot(page, 'psp-menu');
  assert.equal(await picker(page, '화질').evaluate(e => e.value), 'normal');
  await pick(page, '화질', 'sharp');
  await page.waitForTimeout(250);
  assert.deepEqual((({quality, skip}) => [quality, skip])(await page.t()), [3, false]);
  await pick(page, '화질', 'fast');
  await pick(page, '화면 효과', 'crt');
  await page.waitForTimeout(250);
  t = await page.t();
  assert.deepEqual([t.quality, t.skip, t.effect], [1, true, 'crt']);
  // Save into 1, then load it.
  await page.locator('#content .row').nth(1).locator('button').first().click();
  await page.locator('.choices button').nth(1).click();
  await page.waitForFunction(() => window.__psp.slots['1']);
  await page.waitForFunction(() => document.getElementById('sheet').hidden);
  await page.click('#menu');
  await page.waitForSelector('#sheet[open] .picker');
  await page.locator('#content .row').nth(1).locator('button').nth(1).click();
  await page.locator('.choices button').nth(1).click();
  await playing(page);
  await page.waitForFunction(() => document.getElementById('sheet').hidden && window.__psp.log.at(-1) === 'resume');
  t = await page.t();
  assert(t.log.includes('load:1'));
  assert.equal(t.keep, true);  // the continue save is kept after loading another slot
  // Back with the menu open closes only the menu.
  await page.click('#menu');
  await page.waitForSelector('#sheet[open] .picker');
  await page.evaluate(() => VuvoRetroPlay.back());
  assert.equal(await page.evaluate(() => document.getElementById('sheet').hidden), true);
  assert.equal((await page.t()).closed, false);
  await page.evaluate(() => VuvoRetroPlay.back());  // kept continue save: asks first, as for the other systems
  await page.waitForSelector('.choices');
  await page.locator('.choices button').nth(1).click();
  await page.waitForFunction(() => window.__psp.closed);
  out.errors1 = page.errors;

  // 3. Sideways, with a continue save: resumed, back saves and leaves at once.
  page = await open({slots: {auto: Date.now() - 5000}}, {width: 915, height: 412});
  await playing(page);
  await page.waitForTimeout(200);
  await shot(page, 'psp-landscape');
  const boxes = await page.$$eval('#stick,[data-dpad],.wing button:not([hidden]),.deck button', els => els.map(e => { const r = e.getBoundingClientRect(); return [e.id || e.dataset.key || 'pad', r.left, r.top, r.right, r.bottom]; }));
  for (const [n, l, tp, r, bt] of boxes) assert(l >= -1 && tp >= -1 && r <= 916 && bt <= 413, n + ' off screen');
  const stick = boxes.find(q => q[0] === 'stick');
  for (const q of boxes) if (q !== stick) assert(q[3] <= stick[1] || q[1] >= stick[3] || q[4] <= stick[2] || q[2] >= stick[4], 'stick over ' + q[0]);
  t = await page.t();
  assert(t.log.includes('autoload'));
  assert.equal(t.keep, false);
  await page.evaluate(() => { window.__psp.menu = true; });  // a gamepad's menu button
  await page.waitForSelector('#sheet[open] .picker');
  await page.evaluate(() => VuvoRetroPlay.back());
  // The game goes on before it is left: only then is there something new to save.
  await page.waitForFunction(() => window.__psp.log.at(-1) === 'resume' && !window.__psp.paused);
  await page.waitForTimeout(150);
  await page.evaluate(() => VuvoRetroPlay.back());
  await page.waitForFunction(() => window.__psp.closed);
  t = await page.t();
  assert.deepEqual(t.log.slice(-2), ['save:auto', 'pause']);
  assert.equal(t.log.filter(l => l === 'save:auto').length, 2, 'saved for the menu and once on the way out');
  out.errors2 = page.errors;

  // 4. A continue save that cannot be loaded: asks, starts over, keeps the old one.
  page = await open({slots: {auto: 5}, badAuto: true});
  // Again from the save, from the start, or out.
  await page.waitForFunction(() => document.querySelectorAll('#sheet[open] #content button').length === 3);
  await page.locator('#content button').nth(1).click();
  await page.waitForFunction(() => window.__psp.log.at(-1) === 'resume');
  await playing(page);
  t = await page.t();
  assert(t.log.includes('reset') && t.keep === true && t.slots.auto === 5, JSON.stringify(t.log));

  // 5. A file PPSSPP cannot open: says so, closes.
  page = await open({fail: true});
  await page.waitForSelector('#sheet[open] button.secondary');
  out.fail = await page.evaluate(() => document.getElementById('content').textContent.slice(0, 90));
  await page.locator('#content button.secondary').last().click();  // from the start, or out
  await page.waitForFunction(() => window.__psp.closed);

  // 6. The game stops by itself.
  page = await open();
  await playing(page);
  await page.evaluate(() => { window.__psp.phase = 'stopped'; });
  await page.waitForFunction(() => document.querySelectorAll('#sheet[open] #content button').length === 3);  // again, from the start, or out
  await page.evaluate(() => VuvoRetroPlay.back());
  await page.waitForFunction(() => window.__psp.closed);

  // 7. PPSSPP no longer answers: it says the game was not saved, and leaving still works.
  page = await open();
  await playing(page);
  await page.evaluate(() => { window.VuvoRetroEngine.pspAnswer = () => ''; });
  await page.evaluate(() => VuvoRetroPlay.back());
  await page.waitForSelector('#sheet[open] button.danger', {timeout: 15000});
  assert.equal((await page.t()).closed, false);
  await page.locator('#content button.danger').click();
  await page.waitForFunction(() => window.__psp.closed, null, {timeout: 12000});

  // 8. The continue save chosen in the menu goes back to that moment.
  page = await open({slots: {auto: 5}});
  await playing(page);
  await page.click('#menu');
  await page.waitForSelector('#sheet[open] .picker');
  await page.locator('#content .row').nth(0).locator('button').first().click();
  await page.locator('.choices button').nth(1).click();
  await page.waitForFunction(() => window.__psp.log.includes('load:auto'));
  await playing(page);

  assert.deepEqual([...out.errors1, ...out.errors2], []);
  console.log(JSON.stringify(out));
  console.log('psp-page: ok');
  await b.close();
})().catch(e => { console.error(e); process.exit(1); });
