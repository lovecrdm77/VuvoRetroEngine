'use strict';
// Run with node tests/player-contract.cjs. Only the environment is stubbed.
// All three create() functions and the frozen objects they expose are production code.
const assert = require('node:assert/strict');
const fs = require('node:fs');
globalThis.cancelAnimationFrame = () => {};
globalThis.window = new EventTarget();
globalThis.document = Object.assign(new EventTarget(), {hidden:false});
globalThis.T = text => text;
globalThis.RetroInput = {attach:() => ({clear(){},sample:()=>0,dispose(){}})};
document.createElement = () => ({style:{},dataset:{},getContext:()=>({})});
globalThis.RetroLibrary = {onWarning:() => () => {}};
for (const script of ['engines','output','player','arcade-player','psp-native']) require('../assets/player/'+script+'.js');
const host = Object.assign(new EventTarget(),{dataset:{},querySelector:()=>null});
const args = {root:host,host,canvas:document.createElement("canvas"),stick:host};
const players = [RetroPlayer,RetroArcadePlayer,RetroPspNative].map(p=>p.create(args));
const page = fs.readFileSync(require.resolve('../assets/player/play.js'),'utf8');
const bridge = page.slice(page.indexOf('const all = [consoles,arcade,psp]'),page.indexOf('window.VuvoRetroPlay ='));
const calls = new Set(Array.from(bridge.matchAll(/\b(?:next|other|now\(\)|p)\.(\w+)\(/g),m=>m[1]));
for (const method of ['start','settle','save','pause','resume','close','state','effect','mute','speed','unlockAudio','cancel','reset'])
  assert(calls.has(method), 'Unrecognized play.js binding '+method);
(async()=>{
  for (const [i,p] of players.entries()) {
    for (const method of calls) {
      // Only the DOS menu has an in-place reset. Other players restart via open().
      if (i && method==='reset') continue;
      assert.equal(typeof p[method],'function',['console','arcade','PSP'][i]+'.'+method);
    }
  }
  for (const p of players) await p.settle();
  console.log('Player contracts OK',players.length,[...calls].join(','));
})().catch(e=>{console.error(e);process.exitCode=1});
