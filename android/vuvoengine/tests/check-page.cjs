'use strict';
// Desktop check of the hidden check page (web/check.html) in headless Edge, with our own SNES test program:
// every shared file loads, and a game in a ZIP gets the same answer as the loose file.
// node tests/check-page.cjs <own.sfc> [player folder]
const fs = require('fs'), path = require('path'), assert = require('assert'), zlib = require('zlib');
const pw = require(process.env.PLAYWRIGHT || 'playwright');
const ROOT = 'https://appassets.androidplatform.net/', rom = fs.readFileSync(process.argv[2]);
const dirs = process.argv[3] ? [process.argv[3]] : [path.join(__dirname, '..', 'web'), path.join(__dirname, '..', 'assets', 'player')];
const mime = n => n.endsWith('.js') ? 'application/javascript' : n.endsWith('.html') ? 'text/html' : n.endsWith('.wasm') ? 'application/wasm' : 'application/octet-stream';
function zip(name, data) {
  const n = Buffer.from(name), crc = zlib.crc32(data), local = Buffer.alloc(30), dir = Buffer.alloc(46), end = Buffer.alloc(22);
  local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt32LE(crc, 14); local.writeUInt32LE(data.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(n.length, 26);
  dir.writeUInt32LE(0x02014b50, 0); dir.writeUInt16LE(20, 4); dir.writeUInt16LE(20, 6); dir.writeUInt32LE(crc, 16); dir.writeUInt32LE(data.length, 20); dir.writeUInt32LE(data.length, 24); dir.writeUInt16LE(n.length, 28);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10); end.writeUInt32LE(46 + n.length, 12); end.writeUInt32LE(30 + n.length + data.length, 16);
  return Buffer.concat([local, n, data, dir, n, end]);
}
const files = {1: rom, 2: zip('own.sfc', rom)};
(async () => {
  const b = await pw.chromium.launch({headless: true, executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'});
  const page = await b.newPage(), errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.route(ROOT + '**', r => {
    const p = decodeURIComponent(new URL(r.request().url()).pathname), game = /^\/vr\/check\/(\d+)\/0$/.exec(p);
    if (game) return r.fulfill({body: files[game[1]], contentType: 'application/octet-stream'});
    const f = dirs.map(d => path.join(d, p.replace(/^\/player\//, ''))).find(f => fs.existsSync(f));
    return f ? r.fulfill({body: fs.readFileSync(f), contentType: mime(f)}) : r.fulfill({status: 404, body: ''});
  });
  await page.addInitScript(() => { window.__r = {done: {}}; window.VuvoRetroCheckHost = {ready: ok => { __r.ready = ok; }, done: (job, t) => { __r.done[job] = JSON.parse(t); }, coreNative: () => false}; });
  await page.goto(ROOT + 'player/check.html'); await page.waitForFunction(() => '__r' in window && __r.ready !== undefined, null, {timeout: 20000});
  const have = await page.evaluate(() => ['RetroCarts', 'RetroArchives', 'RetroZipSet', 'RetroArcade', 'RetroMame', 'RetroBootCheck'].filter(n => !globalThis[n]));
  const ask = async (job, name, member) => { await page.evaluate(([j, t]) => { VuvoRetroCheckPage.run(j, t); }, [job, JSON.stringify({version: 1, system: 'snes', offset: 0, bundle: false, member, files: [{name}]})]);
    return (await page.waitForFunction(j => __r.done[j], job, {timeout: 90000})).jsonValue(); };
  const loose = await ask(1, 'own.sfc', 0), packed = await ask(2, 'own.zip', 1);
  console.log(JSON.stringify({ready: await page.evaluate(() => __r.ready), missing: have, errors, loose, packed}));
  await b.close();
  assert.deepEqual(errors, []); assert.deepEqual(have, []);
  for (const r of [loose, packed]) assert.notEqual(r.reason, 'engine');
  assert.deepEqual([packed.ok, packed.reason], [loose.ok, loose.reason]);
  console.log('check-page: ok');
})().catch(e => { console.error(String(e.message).split('\n')[0]); process.exit(1); });
