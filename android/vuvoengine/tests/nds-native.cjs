const fs=require('fs'),assert=require('node:assert/strict'),vm=require('node:vm'),folder=__dirname+'/../assets/player/',read=f=>fs.readFileSync(folder+f+'.js','utf8');
const data=new Map(),run=async(keys,cb)=>{const r=cb(keys.map(k=>data.get(k)));for(let [k,v] of r.changes||[])data.set(k,v);return {persistent:true,value:r.value}};
globalThis.RetroStorage={create:()=>run};
globalThis.T=k=>k;let made,got,queue,door;
globalThis.Worker=class{
 constructor(url){
 let self={crypto,close:()=>{},postMessage:value=>queueMicrotask(()=>this.onmessage?.({data:value}))};this.self=self;
 vm.runInNewContext(made,{self,crypto,TextEncoder,Uint8Array,Uint32Array,DataView,ArrayBuffer,Int16Array,Uint8ClampedArray,console,atob})
 }
 postMessage(data){queueMicrotask(()=>this.self.onmessage({data}))}terminate(){}
};
globalThis.Blob=class{constructor(x){made=x.join('')}};
globalThis.URL={createObjectURL:()=>'',revokeObjectURL:()=>{}};
globalThis.addEventListener=(type,fn)=>{if(type==='message')queue=fn};
globalThis.VuvoRetroEngine={coreNative:k=>true,corePort(){let p={postMessage:q=>{let a=new Uint8Array(q),r=new ArrayBuffer(4),o=op=>a[0]===op;if(o(1))assert.equal(a[1],7);
if(o(4)){got=a.slice(8);assert.equal(a[1],1)}
if(o(2)){assert.deepEqual([...a.slice(8)],[1,103,82,0]);r=new ArrayBuffer(28+256*384*4+3200);let v=new DataView(r);v.setUint32(4,256,true);v.setUint32(8,384,true);v.setUint32(12,800,true);v.setFloat64(20,59.8261,true)}
if(o(3)){r=new ArrayBuffer(21);let v=new DataView(r);v.setUint32(4,6,true);v.setUint32(8,3,true)}
queueMicrotask(()=>p.onmessage({data:r}))}};queue({data:'vuvo-core-port',ports:[p]})}};
const hash=b=>require("crypto").createHash("sha256").update(b).digest("hex");
(async()=>{
 for(let f of ['engines','native-cores','library','nds-assets','nds'])vm.runInThisContext(read(f));
 const rom=new Uint8Array(Buffer.from(RetroNdsAssets.demo,'base64')),id=hash(rom),g={system:'nds',id,name:'test'};
 const old={system:'nds',romHash:id,engine:'skyemu@e339dc73ef72-v1',state:new Uint8Array([8,6,4]),sram:new Uint8Array([3,4,5])};
 old.checksum=hash(['nds',old.engine,id,hash(old.state),hash(old.sram)].join('|'));
 const key='g:nds:'+id,slot='s:'+key+':auto';
 data.set(key,{key,tag:'1',...g,playedMs:1,slots:{auto:{revision:1}}});data.set(slot,old);
 const {backup,row}=await RetroLibrary.load(g,'auto');
 assert.equal(backup.engine,old.engine);
 const eng=await RetroEngines.open('nds',rom,{backup});
 assert.deepEqual(got,old.sram);assert.equal(eng.engine.id,'melonds');
 let f=await eng.frame(0,{x:103,y:82});assert(f.nds&&f.hz===48000&&f.pcm.length===1600);
 let snap=await eng.snapshot();assert.equal(snap.engine,'melonds@1.1-b86390e4-v1');
 let saved=await RetroLibrary.record(row,1,'auto',snap);await RetroLibrary.record(saved.value,1,'auto',snap);
 assert.deepEqual(data.get(slot).skyemu,old);
 await assert.rejects(()=>RetroEngines.open('nds',rom,{backup:{...backup,sram:new Uint8Array([1])}}));
 console.log('legacy/battery/checksum/pen/frames/snapshot/repeated-write archive OK')
})().catch(e=>{console.error(e.message,String(e.stack).split('\n').slice(1,3));process.exit(1)})