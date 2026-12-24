'use strict';
const assert=require('node:assert/strict'),fs=require('fs'),crypto=require('crypto'),path=require('path');
const root=path.resolve(__dirname,'../assets/player');
const code=fs.readFileSync(path.join(root,'nds.js'),'utf8');
const mem=new ArrayBuffer(32768);
new Int16Array(mem).fill(128);
let ptr=0,api={sound:()=>ptr,memory:{buffer:mem}};
const audio=new Function('api','assert','T',code.slice(code.indexOf('    function audio(n)'),code.indexOf('    function frame({mask'))+';return audio')(api,assert,x=>x);
for(const [count,want] of [[0,0],[1,0],[1604,1604],[8193,1606],[16382,1606],[16384,1606],[16386,0],[4294967295,0]]) {
 const r=audio(count);assert.equal(r.pcm.length,want);assert.equal(r.resync,count>3212);
 if(r.resync&&want){assert.equal(r.pcm[0],0);assert.equal(r.pcm.at(-1),128)}
}
ptr=8;assert.throws(()=>audio(16382));ptr=0;
for(let i=0;i<1000;i++)assert.equal(audio(16382).pcm.length,1606);
console.log('8 counts, 1 invalid pointer, 1000 long ticks OK');
globalThis.T=s=>s;
for(const n of ['engines','cartridges','mame','nds-assets','nds'])require(path.join(root,n+'.js'));
const wasm=new WebAssembly.Module(Buffer.from(RetroNdsAssets.wasm,'base64'));
const rom=Buffer.from(RetroNdsAssets.demo,'base64');
const digest=x=>crypto.createHash('sha256').update(x).digest('hex');
function measure(adjust){
 const a=new WebAssembly.Instance(wasm).exports;
 const need=a.cart()+rom.length-a.memory.buffer.byteLength;
 if(need>0)a.memory.grow(Math.ceil(need/65536));
 new Uint8Array(a.memory.buffer,a.cart(),rom.length).set(rom);
 a.rtc(2026,12,20,0,1,2,3);assert.equal(a.start(rom.length),1);
 const copy=new Function('api','assert','T',code.slice(code.indexOf('    function audio(n)'),code.indexOf('    function frame({mask'))+';return audio')(a,assert,x=>x);
 const h=crypto.createHash('sha256'),counts=[];
 let t=performance.now();
 for(let i=0;i<300;i++) {
  const n=a.frame(i&1,-1,-1,1);counts.push(n);
  const pcm=adjust?copy(n).pcm:new Int16Array(a.memory.buffer,a.sound(),n).slice();
  assert.equal(pcm.length,n);h.update(pcm);
 }
 return {min:Math.min(...counts),max:Math.max(...counts),samples:counts.reduce((x,y)=>x+y),frames:counts.length,pcm:h.digest('hex'),save:digest(new Uint8Array(a.memory.buffer,a.machine(),a.machineSize())),ms:Math.round(performance.now()-t)};
}
let first=measure(false),second=measure(true);console.log(first,second);
assert.deepEqual({...first,ms:0},{...second,ms:0});
