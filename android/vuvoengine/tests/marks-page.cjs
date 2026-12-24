'use strict';
// Mark and recall on the play page with a real WebAssembly core: node tests/marks-page.cjs <system> <game file>
// The core's own frame counter must go back to the marked moment, twice for the older mark, and forth again when undone.
const assert = require('node:assert/strict'), fs = require('fs'), path = require('path');
const pw = require(process.env.PLAYWRIGHT || 'playwright');
const [system, game] = process.argv.slice(2), ROOT = 'https://appassets.androidplatform.net/', player = path.join(__dirname, '..', 'assets', 'player');
const mime = n => n.endsWith('.js') ? 'application/javascript' : n.endsWith('.css') ? 'text/css' : n.endsWith('.html') ? 'text/html' : 'application/octet-stream';
(async () => {
  const b = await pw.chromium.launch({headless: true, executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', args: ['--autoplay-policy=no-user-gesture-required']});
  const context = await b.newContext({viewport: {width: 412, height: 884}, hasTouch: true}), errors = [];
  await context.route('**/*', route => {
    const url = route.request().url(), p = url.slice(ROOT.length);
    if (!url.startsWith(ROOT)) return route.abort();
    if (p === 'vr/request.json') return route.fulfill({contentType: 'application/json', body: JSON.stringify({version: 1, system, title: 'test', entry: 0, member: 0, files: [{name: path.basename(game), size: fs.statSync(game).size}]})});
    if (p === 'vr/file/0') return route.fulfill({contentType: 'application/octet-stream', body: fs.readFileSync(game)});
    const f = path.join(player, p.replace(/^player\//, ''));
    if (!p.startsWith('player/') || !fs.existsSync(f)) return route.fulfill({status: 403, body: ''});
    return route.fulfill({contentType: mime(f), body: fs.readFileSync(f)});
  });
  await context.addInitScript(() => {
    window.VuvoRetroEngine = {close() {}};
    window.__log = [];
    // Only the messages are watched: what was asked of the core and the frame it answered with.
    const Old = Worker;
    window.Worker = class extends Old {
      constructor(...a) { super(...a); this.addEventListener('message', e => { const v = e.data?.value; if (v?.rgba) window.__frame = v.frameCount; if (e.data?.refused) window.__log.push('refused'); }); }
      postMessage(m, ...a) { if (m?.op === 'load' || m?.op === 'snapshot') { const at = performance.now(), f = window.__frame; this.addEventListener('message', () => window.__log.push(m.op + '@' + f + ' ' + Math.round(performance.now() - at) + 'ms'), {once: true}); } return super.postMessage(m, ...a); }
    };
  });
  async function visit() {
    const page = await context.newPage();
    page.on('pageerror', e => errors.push(String(e.message).slice(0, 200)));
    await page.goto(ROOT + 'player/play.html');
    await page.waitForFunction(() => window.__frame > 30, null, {timeout: 15000});
    return page;
  }
  const now = p => p.evaluate(() => window.__frame), text = p => p.evaluate(() => document.getElementById('notice').textContent), wait = ms => new Promise(r => setTimeout(r, ms));
  let page = await visit();
  await page.tap('#recall'); await wait(150);
  assert.match(await text(page), /마크가 없|No mark/);
  await page.tap('#mark'); await wait(1200);
  const first = await now(page);
  await page.tap('#mark'); await wait(1500);
  const before = await now(page);
  await page.tap('#recall'); await wait(300);
  const second = await now(page); if (process.env.SHOW) console.log(second, await page.evaluate(() => window.__log.join(' · ')), await text(page));
  assert(second < before - 40 && second >= first - 5, `second mark: ${first} ${before} ${second}`);
  await page.tap('#recall'); await wait(300);
  const older = await now(page);
  assert(older < first, `older mark: ${first} ${older}`);
  await page.tap('#notice .offer'); await wait(300);
  const undone = await now(page);
  assert(undone >= before - 5, `undone: ${before} ${undone}`);
  await page.close();
  // The newest mark is still there the next time.
  page = await visit();
  await wait(400);
  await page.tap('#recall'); await wait(300);
  const later = await now(page), log = await page.evaluate(() => window.__log.join(' '));
  assert(/load@/.test(log) && !/refused/.test(log), log);
  assert.deepEqual(errors, []);
  console.log('Marks OK', system, JSON.stringify({first, before, second, older, undone, later}));
  await b.close();
})().catch(e => { console.error(String(e.message || e).slice(0, 600)); process.exit(1); });
