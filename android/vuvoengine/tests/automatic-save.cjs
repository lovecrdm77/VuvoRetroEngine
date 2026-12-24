'use strict';
// Delay the disk writer across another frame and a pause. Only the latter may wait.
const assert = require('node:assert/strict');
global.T = text => text;
global.window = new EventTarget();
global.document = Object.assign(new EventTarget(),{hidden:false});
let now = 0, raf;
Object.defineProperty(global,'performance',{value:{now:()=>now}});
global.requestAnimationFrame = f => (raf=f,1);
global.cancelAnimationFrame = () => { raf=null; };
global.RetroInput = {attach:()=>({clear(){},sample:()=>0,dispose(){}})};
global.RetroOutput = {video:()=>({draw(){},clear(){}}),audio:()=>({stop(){},push(){},close(){}})};
global.RetroCarts = {read:async x=>x};
let pending, frames, final, warnings;
global.RetroLibrary = {
  onWarning:()=>()=>{},get:async()=>null,load:async()=>({row:null,backup:null}),begin:async()=>({value:{revision:0}}),
  automatic:()=>({close(){},save(row,elapsed,data){
    return new Promise((resolve,reject)=>{pending={resolve,reject,row,elapsed,data}});
  }}),
  record:async(row,elapsed,slot,data)=>{
    if(slot) final.push([row.revision,slot,data,elapsed]);
    return {persistent:true,value:row};
  }
};
global.RetroEngines = {keys:{},inspect:()=>({features:{input:[]}}),
  takeCartridge:async()=>({frame:async()=>({fps:60,n:++frames}),snapshot:async()=>frames,close(){}})};
require('../assets/player/player.js');
const flush=()=>new Promise(resolve=>setImmediate(resolve));
(async()=>{
  for(const conflict of [false,true]){
    frames=warnings=0;pending=null;final=[];
    const p=RetroPlayer.create({root:{querySelector:()=>null,focus(){}},canvas:{},onWarning:()=>warnings++});
    await p.start({system:'gba',id:'own',name:'test'});
    now+=20001;raf(now);await flush();
    assert.equal(pending.elapsed,20001);
    now+=20;raf(now);await flush();
    assert.ok(frames>pending.data);
    const paused=p.pause();await flush();
    assert.deepEqual(final,[]);
    if(conflict) pending.reject(Object.assign(Error('stale'),{code:'CONFLICT'}));
    else pending.resolve({result:{value:{revision:1}},hashMs:1,storeMs:2});
    await paused;
    assert.equal(p.state().autoProtected,conflict);
    assert.deepEqual(final,conflict?[]:[[1,'auto',frames,20]]);
    assert.equal(warnings,Number(conflict));
    await p.dispose();
  }
  console.log('frames during write, pause order, elapsed time and stale save protection OK');
})().catch(e=>{console.error(e);process.exitCode=1});
