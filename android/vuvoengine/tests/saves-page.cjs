'use strict';
// Desktop check of assets/player/saves.html in headless Edge with a stand-in for SaveBackup.java:
// fill the save database, back it up, change and remove games, restore, compare every row; then a
// damaged backup must leave the database as it was.   node tests/saves-page.cjs
const fs = require('fs'), path = require('path'), assert = require('assert');
const pw = require(process.env.PLAYWRIGHT || 'playwright');
const ROOT = 'https://appassets.androidplatform.net/', web = path.join(__dirname, '..', 'assets', 'player');
(async () => {
  const b = await pw.chromium.launch({headless: true, executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'});
  const context = await b.newContext();
  let files = new Map(), info = null, finished, n = -1;
  await context.exposeFunction('hostCall', (what, a, c, left) => {
    if (what === 'item') { n = a; files.set('web/' + a + '.json', Buffer.from(c)); files.set('web/' + a + '.bin', Buffer.alloc(0)); }
    else if (what === 'bytes') files.set('web/' + n + '.bin', Buffer.concat([files.get('web/' + n + '.bin'), Buffer.from(a, 'base64')]));
    else finished({what, a, c, left});
  });
  // The Java bridge answers at once; here the calls are queued in order and answered true.
  await context.addInitScript(() => {
    let line = Promise.resolve();
    const call = (...x) => { line = line.then(() => window.hostCall(...x)); return true; };
    window.VuvoRetroSaves = {item: (n, j) => call('item', n, j), bytes: s => call('bytes', s), done: (a, c, left) => call('done', a, c, left), fail: w => call('fail', w)};
  });
  await context.route('**/*', route => {
    const p = new URL(route.request().url()).pathname;
    if (p === '/player/blank.html') return route.fulfill({contentType: 'text/html', body: '<!doctype html>'});
    if (['/player/saves.html', '/player/saves.js', '/player/engines.js'].includes(p)) return route.fulfill({contentType: p.endsWith('.js') ? 'application/javascript' : 'text/html', body: fs.readFileSync(path.join(web, path.basename(p)))});
    if (p === '/vr/vuvoretro-saves.json') return route.fulfill({contentType: 'application/json', body: JSON.stringify(info)});
    const f = files.get(p.slice(4));
    return f ? route.fulfill({contentType: 'application/octet-stream', body: f}) : route.fulfill({status: 403, body: ''});
  });
  const run = async mode => {
    const page = await context.newPage(), answer = new Promise(r => { finished = r; });
    await page.goto(ROOT + 'player/saves.html#' + mode);
    const r = await answer;
    await page.close();
    return r;
  };
  const inDb = async (fn, arg) => {
    const page = await context.newPage();
    await page.goto(ROOT + 'player/blank.html');
    const r = await page.evaluate(`(async arg => {
      const db = await new Promise((y,n) => { const q = indexedDB.open('VuvoRetro',1); q.onupgradeneeded = () => q.result.createObjectStore('items'); q.onsuccess = () => y(q.result); q.onerror = n; });
      const wait = q => new Promise((y,n) => { q.onsuccess = () => y(q.result); q.onerror = n; });
      const out = await (${fn})(db,wait,arg); db.close(); return out; })(${JSON.stringify(arg ?? null)})`);
    await page.close();
    return r;
  };
  const dump = () => inDb(`async (db,wait) => { const s = db.transaction('items').objectStore('items'), keys = await wait(s.getAllKeys()), rows = [];
    for (const k of keys) { const v = await wait(db.transaction('items').objectStore('items').get(k)); const h = async b => [b.length,...new Uint8Array(await crypto.subtle.digest('SHA-256',b))].join();
      rows.push([k,JSON.stringify(v.state ? {...v,state:await h(v.state),sram:await h(v.sram)} : v)]); } return rows; }`);
  const empty = await run('backup');
  assert.deepStrictEqual([empty.what, empty.a, empty.c], ['done', 0, 0], 'empty backup');
  // The names and versions of the engines in this build: a save of another one is left out.
  const g = {T: t => t};
  new Function('globalThis', 'T', fs.readFileSync(path.join(web, 'engines.js'), 'utf8'))(g, g.T);
  const engines = Object.fromEntries(['gba', 'snes', 'nds', 'arcade'].map(s => { const e = g.RetroEngines.inspect(s).engine; return [s, e.id + '@' + e.version]; }));
  await inDb(`async (db,wait,engines) => {
    const hex = b => Array.from(new Uint8Array(b),v => v.toString(16).padStart(2,'0')).join(''), sha = async b => hex(await crypto.subtle.digest('SHA-256',b));
    const all = [];
    const bytes = (n,seed) => { const b = new Uint8Array(n); for (let i = 0; i < n; i++) b[i] = (i*31+seed*17+(i>>9)) & 255; return b; };
    ['gba','snes','nds','arcade'].forEach((system,i) => {
      const id = String(i+1).repeat(64), key = 'g:'+system+':'+id, slots = {};
      for (const slot of i === 3 ? ['1'] : ['auto','2']) { slots[slot] = {revision:i+1,savedAt:1000+i};
        all.push([{system,engine:engines[system],romHash:id,state:bytes(i === 2 ? 5000001 : 70000+i,i),sram:bytes(i === 0 ? 0 : 8192,i+9)},'s:'+key+':'+slot]); }
      all.push([{key,system,id,name:'시험 '+i,tag:'t-'+i,favorite:i === 1,plays:i,playedMs:i*100,lastPlayed:i,slots},key]);
    });
    for (const [r] of all) if (r.state) { const state = await sha(r.state);
      r.checksum = r.system === 'arcade' ? state : await sha(new TextEncoder().encode([r.system,r.engine,r.romHash,state,await sha(r.sram)].join('|'))); }
    const tx = db.transaction('items','readwrite'), s = tx.objectStore('items');
    for (const [row,k] of all) s.put(row,k);
    return new Promise(y => { tx.oncomplete = () => y(1); }); }`,engines);
  const first = await dump();
  files = new Map();
  const saved = await run('backup');
  assert.deepStrictEqual([saved.what, saved.a, saved.c], ['done', 11, 4]);
  info = {format: 1, items: saved.a, games: saved.c, psp: 0};
  // One game gone, one changed with a newer extra slot, one the backup does not know.
  await inDb(`async (db,wait) => { const tx = db.transaction('items','readwrite'), s = tx.objectStore('items');
    const gba = 'g:gba:'+'1'.repeat(64), snes = 'g:snes:'+'2'.repeat(64), other = 'g:nes:'+'9'.repeat(64);
    for (const k of [gba,'s:'+gba+':auto','s:'+gba+':2']) s.delete(k);
    s.put({key:snes,system:'snes',id:'2'.repeat(64),name:'x',tag:'new',favorite:false,plays:99,playedMs:1,lastPlayed:1,slots:{3:{revision:9,savedAt:9}}},snes);
    s.put({system:'snes',romHash:'2'.repeat(64),state:new Uint8Array(5),sram:new Uint8Array(0)},'s:'+snes+':3');
    s.put({key:other,system:'nes',id:'9'.repeat(64),name:'남는 게임',tag:'o',favorite:true,plays:1,playedMs:1,lastPlayed:1,slots:{}},other);
    return new Promise(y => { tx.oncomplete = () => y(1); }); }`);
  const back = await run('restore');
  assert.deepStrictEqual([back.what, back.left], ['done', 0], JSON.stringify(back));
  const after = await dump();
  assert.deepStrictEqual(after.filter(([k]) => !k.includes(':nes:')), first, 'restored rows differ');
  assert.strictEqual(after.length, first.length + 1, 'a game outside the backup must stay');
  // A save of another engine version and one that is not as it was saved: both left out, what is there stays.
  const whole = files;
  files = new Map(whole);
  for (const [k, v] of whole) {
    if (!k.endsWith('.json')) continue;
    const row = JSON.parse(v);
    if (row.key.startsWith('s:g:gba') && row.key.endsWith(':auto')) files.set(k, Buffer.from(String(v).replace(engines.gba, 'old@1')));
    if (row.key.startsWith('s:g:nds') && row.key.endsWith(':2')) { const bin = Buffer.from(whole.get(k.replace('.json', '.bin'))); bin[99] ^= 1; files.set(k.replace('.json', '.bin'), bin); }
  }
  const some = await run('restore');
  assert.deepStrictEqual([some.what, some.left], ['done', 2], JSON.stringify(some));
  assert.deepStrictEqual(await dump(), after, 'a save that cannot be used replaced one that can');
  files = whole;
  // Damage: a save whose record names another game, and a record without its save.
  const keep = files;
  for (const damage of ['slot', 'key', 'bytes']) {
    files = new Map(keep);
    for (const [k, v] of keep) {
      if (!k.endsWith('.json')) continue;
      const row = JSON.parse(v);
      if (damage === 'slot' && row.key.startsWith('s:g:gba')) { row.key = 's:g:gba:' + 'f'.repeat(64) + ':auto'; files.set(k, Buffer.from(JSON.stringify(row))); }
      if (damage === 'key' && row.key.startsWith('g:nds')) { row.key = 'x'; files.set(k, Buffer.from(JSON.stringify(row))); }
      if (damage === 'bytes' && row.key.startsWith('s:g:arcade')) files.set(k.replace('.json', '.bin'), Buffer.alloc(3));
    }
    const r = await run('restore');
    assert.strictEqual(r.what, 'fail', damage);
    assert.deepStrictEqual(await dump(), after, damage + ' changed the saves');
  }
  console.log('통과: 빈 백업, 백업 11줄·4게임, 복원 후 모든 줄 일치, 백업에 없는 게임 유지, 쓸 수 없는 저장본 2개는 건너뛰고 기존 것 유지, 손상 3종에서 기록 유지');
  await b.close();
})().catch(e => { console.error(e); process.exit(1); });
