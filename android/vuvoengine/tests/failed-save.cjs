'use strict';
const fs=require('node:fs'),assert=require('node:assert/strict'),crypto=require('node:crypto');
global.T=x=>x;global.window=new EventTarget();global.document=Object.assign(new EventTarget(),{hidden:false});
let raf,shots=0,records=0,halted=0;
global.requestAnimationFrame=fn=>(raf=fn,1);global.cancelAnimationFrame=()=>{};
global.RetroInput={attach:()=>({clear(){},sample:()=>0,dispose(){}})};
global.RetroOutput={video:()=>({draw(){},clear(){}}),audio:()=>({stop(){halted++},push(){},close(){}})};
let old=Buffer.from('test restore data');const digest=()=>crypto.createHash('sha256').update(old).digest('hex');
global.RetroCarts={read:async e=>e};
let row={slots:{auto:{revision:1}}},loads=0;
global.RetroLibrary={get:async()=>row,load:async()=>({row,backup:old}),onWarning:()=>()=>{},begin:async()=>({value:row}),record:async(r,t,slot,b)=>{if(slot){records++;old=b}return {value:r,persistent:true}}};
global.RetroEngines={keys:{},inspect:()=>({features:{input:[]}}),takeCartridge:async(c,e,{backup})=>{if(backup)loads++;
 let n=0;return {frame:async()=>{if(n++===0)return {fps:60};throw Error('intentional failure')},snapshot:async()=>{shots++;return Buffer.from('bad')},close(){}}}};
require('../assets/player/player.js');
(async()=>{
const orig=digest(),root={querySelector:()=>null,focus(){}};
for(let system of ['gba','gb','gbc','nes','snes','sms','gg','md','pce','nds','psx','apple2','msx','dos']){
 for(let restart of [false,true,null]){
 const p=RetroPlayer.create({root,canvas:{}}),entry={id:system,system,name:'test'};
 await p.start(entry);raf(performance.now()+1);await new Promise(r=>setImmediate(r));
 assert.equal(p.state().failed,true);assert.equal(p.state().problem,'intentional failure');
 if(restart!==null){await p.start(entry,{restart,protectAuto:true});assert.equal(p.state().autoProtected,true)}
 await p.close({keepFrame:true});assert.equal(orig,digest());await p.dispose();
 }}
 assert.equal(shots+records,0);console.log({loads,shots,records,halted,checksumUnchanged:true})
})().catch(e=>{console.error(e);process.exitCode=1});