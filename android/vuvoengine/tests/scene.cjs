'use strict';
const assert=require('node:assert/strict'),scenes=require('../web/scene.js');
let seed=7;
function pixel(k,x,y,t){
 if(k==='noise')return (seed=(Math.imul(seed,1664525)+1013904223)>>>0)>>>8;
 if(k==='logo')return x>10&&x<54&&y>10&&y<36 ? (x>>2)*0x111319 : 0;
 if(k==='title')return y<14 || y>36?0x181830:((x>>3)+(y>>3)*3)*0x132251;
 return x>=t && x<t+9 && y>20 && y<31?0xfaff02:((x>>4)+(y>>3)*2)*0x123578;
}
function frame(k,t){
 const rgba=new Uint8ClampedArray(64*48*4);
 for(let y=0;y<48;y++)for(let x=0;x<64;x++){
   const v=pixel(k,x,y,t);
   rgba.set([v>>16&255,v>>8&255,v&255,255],(y*64+x)*4);
 }
 return {rgba,width:64,height:48,aspect:4/3};
}
function old(v){
 const a=v.rgba,b=new Map();
 for(let i=0;i<a.length;i+=20){const key=(a[i]>>3)<<10|(a[i+1]>>3)<<5|(a[i+2]>>3);b.set(key,(b.get(key)||0)+1)}
 const n=Math.ceil(a.length/20);
 return (1-Math.max(...b.values())/n)*Math.min(16,[...b.values()].filter(v=>v>n/600).length);
}
const camera=scenes.camera(),all=[];
let best,high=0,good=0;
for(let sec=1;sec<=120;sec++){
 const k=sec<6?'noise':sec<12?'logo':sec<27?'title':'game';
 const f=frame(k,sec%40);
 if(sec>=4 && good<2){const q=old(f);if(q>high){best=k;high=q}if(q>=3)good++}
 camera.add(f,sec);all.push([k,f]);
}
const now=all.find(([_,v])=>Buffer.from(v.rgba).equals(Buffer.from(camera.best().rgba)))?.[0];
assert(['logo','noise'].includes(best));assert(['game','title'].includes(now));
const a=scenes.activity();a.phase(true,0);a.input(100);a.phase(false,30000);a.phase(true,100000);
a.input(120000);assert(!a.ready(120000));a.input(130100);assert(a.ready(130100));
assert.equal(scenes.choose([{common:true}]).length,0);
console.log('old',best,'new',now,'paused time excluded, common excluded');