'use strict';
// Desktop check of assets/player/play.html with the same URLs PlayerActivity serves
// (https://appassets.androidplatform.net/player/*, vr/request.json, vr/file/N), in headless Edge.
// node tests/play-page.cjs <system> <game file> [seconds]   -> prints phase, centre pixel, errors
const fs = require('fs'), path = require('path');
const pw = require(process.env.PLAYWRIGHT || 'playwright');
const [system, game, secs = '4'] = process.argv.slice(2);
const ROOT = 'https://appassets.androidplatform.net/';
const player = path.join(__dirname, '..', 'assets', 'player');
const mime = n => n.endsWith('.js') ? 'application/javascript' : n.endsWith('.css') ? 'text/css' : n.endsWith('.html') ? 'text/html' : 'application/octet-stream';
(async () => {
  const b = await pw.chromium.launch({headless: true, executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    args: ['--autoplay-policy=no-user-gesture-required']});
  const page = await b.newPage({viewport: {width: 960, height: 540}});
  const errors = [], denied = [];
  page.on('pageerror', e => errors.push(String(e.message).slice(0, 200)));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text().slice(0, 200)); });
  await page.route('**/*', route => {
    const url = route.request().url();
    if (!url.startsWith(ROOT)) { denied.push(url.slice(0, 80)); return route.abort(); }
    const p = url.slice(ROOT.length);
    if (p === 'vr/request.json') return route.fulfill({contentType: 'application/json', body: JSON.stringify(
      {version: 1, system, title: 'test', entry: 0, member: +(process.env.MEMBER || 0), files: [{name: path.basename(game), size: fs.statSync(game).size}]})});
    if (p === 'vr/file/0') return route.fulfill({contentType: 'application/octet-stream', body: fs.readFileSync(game)});
    const f = path.join(player, p.replace(/^player\//, ''));
    if (!p.startsWith('player/') || !fs.existsSync(f)) return route.fulfill({status: 403, body: ''});
    return route.fulfill({contentType: mime(f), body: fs.readFileSync(f)});
  });
  await page.addInitScript(() => { window.VuvoRetroEngine = {close() { window.__closed = true; }}; });
  await page.goto(ROOT + 'player/play.html');
  await page.waitForTimeout(+secs * 1000);
  const r = await page.evaluate(() => {
    const c = document.getElementById('screen');
    let px = null;
    try { const g = document.createElement('canvas'); g.width = c.width; g.height = c.height; const x = g.getContext('2d');
      x.drawImage(c, 0, 0); px = [...x.getImageData(c.width >> 1, c.height >> 1, 1, 1).data]; } catch (e) { px = String(e); }
    return {deckHidden: document.getElementById('console').hidden, sheet: !document.getElementById('sheet').hidden && document.getElementById('caption').textContent,
      sheetText: document.getElementById('content').textContent.slice(0, 160), playing: document.getElementById('playing').textContent,
      problem: document.getElementById('problem').hidden ? '' : document.getElementById('problem').textContent, px, canvas: [c.width, c.height]};
  });
  // Leave and check the page asks the app to close.
  await page.click('#leave').catch(() => {});
  await page.waitForTimeout(800);
  r.closed = await page.evaluate(() => !!window.__closed);
  console.log(JSON.stringify({...r, errors, denied}));
  await b.close();
})().catch(e => { console.error(e); process.exit(1); });
