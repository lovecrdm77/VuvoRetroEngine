(() => {
  'use strict';
  // The Android app has no NDS engine (the engine app runs NDS): then only the example's identity is here.
  const asset=globalThis.RetroNdsAssets;
  function header(b,size) {
    function check(ok,msg=T("NDS 헤더가 잘렸거나 올바르지 않습니다.")) {
      if (!ok) throw Object.assign(new Error(msg),{code:'NDS_HEADER'});
    }
    check(size>=1024 && b.byteLength>=0x160);
    check(size<=512*1024*1024,T("이 NDS 엔진은 최대 512MiB의 카드 이미지를 지원합니다."));
    check(b[0x12]===0 || b[0x12]===2,T("DSi 전용 게임은 이 엔진에서 실행할 수 없습니다."));
    const v=new DataView(b.buffer,b.byteOffset,b.byteLength), u=p=>v.getUint32(p,true);
    const part=p=>{
      const start=u(p), entry=u(p+4)&~1, addr=u(p+8), n=u(p+12);
      check(start>=0x160 && !(start%4) && !(addr%4) && n && start+n<=size && entry>=addr && entry<addr+n);
      check((addr>=0x02000000 && addr+n<=0x02400000) || (p===0x30 && addr>=0x037f8000 && addr+n<=0x03810000));
      return [start,start+n];
    };
    const a=part(0x20), c=part(0x30);
    check(a[0]>=c[1] || c[0]>=a[1]);
    for (const off of [0x40,0x48,0x50,0x58]) {
      if (u(off+4)) check(u(off)>=0x160 && u(off)+u(off+4)<=size);
    }
    const used=u(0x80);
    if(used && used!==0xffffffff) check(used<=size && used>=Math.max(a[1],c[1]),T("NDS 파일 끝이 잘렸습니다. 원본을 확인하세요."));
    let crc=0xffff;
    for (let i=0;i<0x15e;i++) {
      crc^=b[i]; for(let j=0;j<8;j++)crc=(crc&1)?(crc>>>1)^0xa001:crc>>>1;
    }
    check(crc===v.getUint16(0x15e,true),T("NDS 헤더 검사값이 다릅니다. 원본을 확인하세요."));
    const text=(start,n)=>String.fromCharCode(...b.subarray(start,start+n)).split('\0')[0].replace(/[^\x20-\x7e]/g,'').trim();
    const raw=text(12,4), code=/^[A-Z0-9]{4}$/.test(raw)?raw:'';
    return {system:'nds',code,gameTitle:text(0,12),revision:b[0x1e],warnings:[]};
  }

  // DS menu text is optional. Only decode the title area covered by its
  // version's CRC. Never treat untrusted banner data as markup or a path.
  function banner(b,locale='ko'){
    if(b.byteLength<0x160)return '';
    const view=new DataView(b.buffer,b.byteOffset,b.byteLength);
    const offset=view.getUint32(0x68,true);
    if(offset<0x160 || offset+0x840>b.length)return '';
    const version=view.getUint16(offset,true);
    if(![1,2,3,0x103].includes(version))return '';
    const max=version===1?5:version===2?6:7;
    const valid=[];
    let crc=0xffff;
    for(let i=0x20;i<0x840+(max-5)*0x100 && offset+i<b.length;i++){
      crc^=b[offset+i];
      for(let k=0;k<8;k++)crc=(crc&1)?(crc>>>1)^0xa001:crc>>>1;
      if(i===0x83f || i===0x93f || i===0xa3f){
        const section=(i-0x83f)>>>8;
        valid[section]=crc===view.getUint16(offset+2+section*2,true);
      }
    }
    const lang=['ja','en','fr','de','it','es','zh','ko'].indexOf(String(locale).toLowerCase().split('-')[0]);
    for(const i of new Set([lang,1,0,7,6,2,3,4,5])){
      if(i<0||i>max||!valid[Math.max(0,i-5)])continue;
      const start=offset+0x240+i*256;
      try{
        const s=new TextDecoder('utf-16le',{fatal:true}).decode(b.subarray(start,start+256));
        const title=s.split(/\0/)[0].split(/\r?\n/).map(t=>t.replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g,'').trim()).find(Boolean);
        if(title)return title;
      }catch{}
    }
    return '';
  }

  // All guest code stays in a dedicated worker with no host imports. A worker
  // can only return pixel/audio data or a bounded, versioned snapshot.
  function run(asset,header,localHash) {
    let api, compiled, identity, cartSize, count=0, lastRtc=-1;
    const assert=(ok,msg)=>{ if(!ok) throw new Error(msg); };
    async function hash(bytes){
      if(!self.crypto?.subtle)return localHash(bytes);
      const h=new Uint8Array(await self.crypto.subtle.digest('SHA-256',bytes));
      return Array.from(h,n=>n.toString(16).padStart(2,'0')).join('');
    }
    async function checksum({state,sram}){
      return hash(new TextEncoder().encode([identity.system,identity.engine,identity.romHash,
        await hash(state),await hash(sram)].join('|')));
    }
    const clock=()=>{
      const now=Date.now();
      if(Math.floor(now/1000)===lastRtc)return;
      lastRtc=Math.floor(now/1000);
      const d=new Date(now);
      api.rtc(d.getFullYear(),d.getMonth()+1,d.getDate(),d.getDay(),d.getHours(),d.getMinutes(),d.getSeconds());
    };
    const view=(p,n)=>new Uint8Array(api.memory.buffer,p,n);
    function init(rom){
      const next=new WebAssembly.Instance(compiled).exports;
      const need=next.cart()+rom.length-next.memory.buffer.byteLength;
      if (need>0) next.memory.grow(Math.ceil(need/65536));
      new Uint8Array(next.memory.buffer,next.cart(),rom.length).set(rom);
      api=next; lastRtc=-1; count=0; clock();
      assert(api.start(rom.length)===1,T("이 NDS 게임의 실행 영역이나 저장 방식을 지원하지 않습니다."));
      assert(api.machineSize()>0 && api.machineSize()<=12*1024*1024 && api.storageSize()<=8*1024*1024,T("NDS 저장 공간을 확인할 수 없습니다."));
    }
    async function open({system,rom,backup,expected}) {
      assert(!api && system==='nds' && rom instanceof Uint8Array,T("NDS 파일이 필요합니다."));
      header(rom,rom.length);
      const code=Uint8Array.from(atob(asset.wasm),c=>c.charCodeAt(0));
      assert(await hash(code)===asset.wasmSha,T("NDS 엔진이 변경되었습니다."));
      compiled=await WebAssembly.compile(code);
      assert(!WebAssembly.Module.imports(compiled).length,T("외부 호출이 포함된 엔진입니다."));
      cartSize=rom.length;
      identity={system,engine:'skyemu@'+asset.version,romHash:await hash(rom)};
      if (expected) assert(identity.romHash===expected,T("검사한 NDS 게임과 내용이 다릅니다."));
      init(rom);
      if (backup) {
        assert(backup.system===system && backup.engine===identity.engine && backup.romHash===identity.romHash &&
          backup.state instanceof Uint8Array && backup.state.length===api.machineSize() &&
          backup.sram instanceof Uint8Array && backup.sram.length===api.storageSize() &&
          await checksum(backup)===backup.checksum,T("다른 게임의 저장본이거나 손상된 저장본입니다."));
        view(api.machine(),backup.state.length).set(backup.state);
        view(api.storage(),backup.sram.length).set(backup.sram);
        api.resume();
        assert(api.storageSize()===backup.sram.length,T("NDS 저장 크기가 다릅니다."));
      }
      return true;
    }
    // bridge.c resets both cursors for each tick. SkyEmu reserves one stereo
    // pair before wrapping (16382 usable shorts). Never read past the ring,
    // even if a broken tick reports a larger count or only half a pair.
    function audio(n) {
      const capacity=16384, perFrame=2*Math.ceil(48000/59.8261);
      if (!Number.isInteger(n) || n>capacity) return {pcm:new Int16Array(),resync:true};
      const pairs=n-(n%2);
      const resync=pairs>perFrame*2;
      const length=resync?perFrame:pairs;
      const data=api.sound();
      assert(Number.isInteger(data) && data>=0 && !(data&1) &&
        data+2*pairs<=api.memory.buffer.byteLength,T("NDS 소리 처리 오류"));
      const pcm=new Int16Array(api.memory.buffer,data+2*(pairs-length),length).slice();
      // Only the newest frame goes to the speaker. Ease in over one ms.
      if (resync) for (let i=0;i<96;i++) pcm[i]*=(i>>1)/48;
      return {pcm,resync};
    }
    function frame({mask,pen}) {
      const map=[1,2,1024,2048,64,128,32,16,512,256,8,4];
      let buttons=0;
      for (let i=0;i<12;i++) if (mask&map[i]) buttons|=1<<i;
      clock();
      const n=api.frame(buttons,pen?.x??-1,pen?.y??-1,1);
      assert(n>=0,T("NDS 소리 처리 오류"));
      const rgba=new Uint8ClampedArray(api.memory.buffer,api.video(),256*384*4).slice();
      const {pcm,resync}=audio(n);
      return {nds:true,rgba,width:256,height:384,pcm,resync,hz:48000,frameCount:++count,fps:59.8261};
    }
    async function snapshot(){
      const state=view(api.machine(),api.machineSize()).slice();
      const sram=view(api.storage(),api.storageSize()).slice();
      return {...identity,state,sram,checksum:await checksum({state,sram})};
    }
    self.onmessage=async({data})=>{
      try {
        let value;
        switch(data.op) {
          case 'open':value=await open(data);break;
          case 'frame':value=frame(data);break;
          case 'snapshot':value=await snapshot();break;
          case 'reset':init(view(api.cart(),cartSize));value=true;break;
          case 'close':self.close();return;
          default:throw new Error(T("NDS 명령을 확인하세요."));
        }
        const buffers=value?.rgba?[value.rgba.buffer,value.pcm.buffer]:value?.state?[value.state.buffer,value.sram.buffer]:[];
        self.postMessage({value},buffers);
      } catch(e) {
        const msg=e instanceof RangeError?T("NDS를 시작할 메모리가 부족합니다. 다른 앱을 닫고 다시 열어 주세요."):
          e instanceof WebAssembly.RuntimeError?T("NDS 엔진이 이 게임에서 멈췄습니다."):e.message;
        self.postMessage({error:msg||T("NDS 엔진 오류")});
      }
    };
  }
  if (asset.wasm && RetroEngines.inspect('nds').engine.id === 'skyemu') RetroEngines.register('skyemu',asset.version,()=>{
    const data=JSON.stringify({wasm:asset.wasm,wasmSha:asset.wasmSha,version:asset.version});
    const blob=new Blob(['"use strict";',globalThis.VuvoI18n?.workerPrelude?.()||'const T=(k,a)=>k.replace(/\{(\d+)\}/g,(m,i)=>a?.[i]??"");','(',run.toString(),')(',data,',',header.toString(),',',RetroMame.sha256js.toString(),');'],{type:'text/javascript'});
    const url=URL.createObjectURL(blob);
    try{return new Worker(url);}finally{URL.revokeObjectURL(url);}
  });
  const demo=Object.freeze({system:'nds',id:asset.demoSha,name:'Starlane.nds',title:T("별빛 길"),starlane:true});
  async function example(io){
    const bytes=Uint8Array.from(atob(asset.demo),c=>c.charCodeAt(0));
    if (RetroMame.sha256js(bytes)!==demo.id) throw new Error(T("내장 NDS 예제가 손상되었습니다."));
    // Our packaged example predates the homebrew layout used by the native loader.
    // Only adapt this verified in-memory example. Imported games keep their exact bytes.
    if (RetroEngines.inspect('nds').engine.id === 'melonds') {
      const view = new DataView(bytes.buffer);
      const start = view.getUint32(32,true), size = view.getUint32(44,true);
      if (start === 0x4000 && size && size <= start-512 && start+size <= bytes.length) {
        bytes.copyWithin(512,start,start+size);
        bytes.fill(0,start,start+size);
        view.setUint32(32,512,true);
        bytes.fill(35,12,16);
        let crc = 0xffff;
        for (const b of bytes.subarray(0,350)) {
          crc ^= b;
          for (let i=0;i<8;i++) crc = (crc>>>1) ^ (crc&1 ? 0xa001 : 0);
        }
        view.setUint16(350,crc,true);
      }
    }
    return (await RetroCarts.scan(new File([bytes],demo.name),io))[0];
  }
  // Use the drawn rectangle, not the containing letterbox, also after rotation.
  function pen(canvas,active,signal) {
    let id=null,point=null,tap=null;
    function clear(){const key=id;id=point=tap=null;if(key!==null&&canvas.hasPointerCapture(key))canvas.releasePointerCapture(key);}
    function read(e){
      const b=canvas.getBoundingClientRect(),scale=Math.min(b.width/256,b.height/192);
      if(!(scale>0))return null;
      const x=Math.floor((e.clientX-b.x-(b.width-256*scale)/2)/scale);
      const y=Math.floor((e.clientY-b.y-(b.height-192*scale)/2)/scale);
      return x<0||y<0||x>255||y>191?null:{x,y};
    }
    canvas.addEventListener('pointerdown',e=>{
      if(!active() || id!==null || e.button!==0)return;
      const pos=read(e);
      if(!pos)return;
      e.preventDefault();
      id=e.pointerId;point=tap=pos;canvas.setPointerCapture(id);
    },{signal});
    canvas.addEventListener('pointermove',e=>{
      if(e.pointerId!==id)return;
      e.preventDefault();point=read(e);
    },{signal});
    canvas.addEventListener('pointerup',e=>{
      if(e.pointerId!==id)return;
      id=point=null;
    },{signal});
    const cancel=e=>{if(e.pointerId===id)clear();};
    for(const type of ['pointercancel','lostpointercapture'])canvas.addEventListener(type,cancel,{signal});
    canvas.addEventListener('contextmenu',e=>e.preventDefault(),{signal});
    for(const type of ['blur','resize','orientationchange','pagehide'])window.addEventListener(type,clear,{signal});
    return {clear,sample(){const v=point||tap;tap=null;return active()?v:null;}};
  }
  function video(top,bottom){
    const main=RetroOutput.video(top), lower=RetroOutput.video(bottom);
    return {
      draw(frame){
        if(frame.width!==256 || frame.height!==384 || !frame.nds){main.draw(frame);return;}
        const bytes=256*192*4;
        main.draw({width:256,height:192,rgba:frame.rgba.subarray(0,bytes)});
        lower.draw({width:256,height:192,rgba:frame.rgba.subarray(bytes)});
      },
      effect(mode){main.effect(mode);lower.effect(mode);},
      clear(){main.clear();lower.clear();}
    };
  }
  globalThis.RetroNds=Object.freeze({header,banner,demo,example,pen,video});
})();
