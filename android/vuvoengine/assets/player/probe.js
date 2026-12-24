(() => {
  'use strict';
  // Observation of an actual offline boot. No screenshots, log text or
  // game data leave the local page. This is deliberately not a playthrough.
  const yieldFrame = () => new Promise(res => setTimeout(res,0));
  const width=192, height=144;
  function sample(ctx,screen,prior) {
    if (!screen || screen.width < 48 || screen.height < 48) return null;
    ctx.drawImage(screen,0,0,width,height);
    const bytes = ctx.getImageData(0,0,width,height).data, values=new Uint16Array(width*height);
    const palette = new Map();
    let changed = 0, light = 0;
    for (let i=0, p=0;i<bytes.length;i+=4,p++) {
      const v = (bytes[i]>>4)*256+(bytes[i+1]>>4)*16+(bytes[i+2]>>4);
      values[p]=v;
      palette.set(v,(palette.get(v) || 0)+1);
      if (v >= 0x300 || (v&240)>=48 || (v&15)>=3) light++;
      if (prior && prior[p] !== v) changed++;
    }
    return {values,color:palette.size>=2 && light>=96 && Math.max(...palette.values())<values.length-96,changed};
  }
  async function boot(game,{signal,onProgress,onFrame,maxMs=60000}={}) {
    const ctrl=new AbortController(), cancel=()=>ctrl.abort();
    if (signal?.aborted) throw new DOMException(T("중지했습니다."),'AbortError');
    signal?.addEventListener('abort',cancel,{once:true});
    const timer=setTimeout(cancel,maxMs);
    const host=document.createElement('div'), screen=document.createElement('canvas');
    host.className='scan-stage'; host.inert=true; host.setAttribute('aria-hidden','true');
    // Software video uses the host's layout even for an off-screen probe.
    Object.assign(host.style,{position:'fixed',left:'-4096px',top:'0',width:'640px',height:'480px',visibility:'hidden',pointerEvents:'none'});
    document.body.append(host);
    screen.width=width; screen.height=height;
    const ctx=screen.getContext('2d',{willReadFrequently:true});
    let session, failed=false, frames=0, changes=0, scenes=0;
    const check=()=>{
      if (signal?.aborted) throw new DOMException(T("중지했습니다."),'AbortError');
      if (ctrl.signal.aborted || failed) throw new Error(T("실행을 확인하지 못했습니다."));
    };
    try {
      if (!ctx) return {ok:false,reason:'canvas'};
      ctx.imageSmoothingEnabled=false;
      const demo=globalThis.RetroArcadeExample;
      // The original test program intentionally replaces its board program.
      const own=!!demo && game.id===demo.id && game.set===demo.set && game.machine===demo.machine;
      function valid(){
        check();
        const audit=session.findings();
        return !audit.missing.length && (own || (!audit.wrong.length &&
          !session.notices().some(v=>/WRONG CHECKSUMS|WRONG LENGTH|NOT FOUND|NO GOOD DUMP|BAD DUMP|required files are missing/i.test(v))));
      }
      async function begin(){
        frames=0;
        session=await RetroMame.open({game,host,base:'engine/',signal:ctrl.signal,volume:0,probe:true,
          onStatus:s=>{ if(s==='failed'||s==='exited') failed=true; }});
        session.pause();
        return valid();
      }
      let last=performance.now();
      async function advance(target,play){
        while (frames<target) {
          check();
          // Isolated virtual switches only. Repeat for slow board self tests.
          if(play && frames>=228){
            const t=(frames-228)%168;
            if(t===0 || t===6)session.press('coin1',t===0);
            if(t===36 || t===42)session.press('start1',t===36);
            if(t===72 || t===96)session.press('right',t===72);
            if(t===108 || t===132)session.press('up',t===108);
            if(t===138 || t===150)session.press('button1',t===138);
          }
          const n=Math.min(6,target-frames);
          session.advance(n);frames+=n;
          if(performance.now()-last>=18){await yieldFrame();last=performance.now();}
        }
        check();
      }
      // One execution with input, one without. Compare the same frames from
      // two fresh boots. An animated title or an attract loop alone must not pass.
      // Samples live in this call only. No savestate or persistent game is opened.
      if(!await begin())return {ok:false,reason:'rom'};
      const samples=new Map();
      let prior=null,moving=false;
      for(let t=120;t<=840;t+=36){
        await advance(t,true);
        const result=sample(ctx,session.canvas,prior);
        if(result)samples.set(t,result);
        if(result?.color){
          if (onFrame && t >= 336) onFrame({width,height,rgba:ctx.getImageData(0,0,width,height).data});
          scenes++;
          if(prior && result.changed>=12)changes++;
          prior=result.values;
          if(t>=336 && changes>=3 && scenes>=4 && result.changed>=12)moving=true;
        }
        onProgress?.(t);
        if(moving && t>=624 && result?.color)break;
      }
      if(!valid())return {ok:false,reason:'rom'};
      const state=session.stats();
      if(!moving || state.frames<frames || state.width<48 || state.height<48 || !samples.get(frames)?.color)
        return {ok:false,reason:'screen',frames,scenes,changes};
      const observed=frames;
      session.close();session=null;
      await yieldFrame();check();
      if(!await begin())return {ok:false,reason:'rom'};
      let aligned=0,responses=0,distinct=false;
      for(let t=120;t<=observed;t+=36){
        await advance(t,false);
        const acted=samples.get(t);
        if(!acted)continue;
        const idle=sample(ctx,session.canvas,acted.values);
        if(!idle)continue;
        if(t<=228){
          if(idle.changed>0)return {ok:false,reason:'control'};
          aligned++;
        }else if(t>=300 && acted.color){
          if(idle.changed>=12)responses++;
          // Disregard a small isolated animation or a changing credit digit.
          if(idle.changed>=384)distinct=true;
          if(aligned>=2 && responses>=2 && distinct){
            if(!valid())return {ok:false,reason:'rom'};
            const stats=session.stats();
            if(stats.frames>=frames && stats.width===state.width && stats.height===state.height)
              return {ok:true,frames:observed,scenes,changes,responses};
          }
        }
      }
      return {ok:false,reason:'control',frames,scenes,changes};
    } catch (e) {
      if (signal?.aborted) throw new DOMException(T("중지했습니다."),'AbortError');
      return {ok:false,reason:ctrl.signal.aborted?'timeout':e.arcade?.kind || 'engine',frames};
    } finally {
      clearTimeout(timer); signal?.removeEventListener('abort',cancel);
      try { session?.close(); } finally { ctrl.abort(); host.remove(); screen.width=screen.height=1; }
    }
  }
  async function test(task,cat,{signal,onProgress}={}) {
    let phase='digest';
    try {
      const result=await RetroFolder.resolve(task,cat,{signal});
      if (!result) return {ok:false,reason:phase};
      phase='assemble';
      const game=await RetroArcade.assemble(result,{signal});
      phase='boot';
      const observation=await boot(game,{signal,onProgress});
      if (!observation.ok) return observation;
      return {...observation,id:game.id,result};
    } catch(e) {
      if (signal?.aborted || e.name==='AbortError') throw e;
      return {ok:false,reason:phase};
    }
  }
  globalThis.RetroProbe=Object.freeze({boot,test});
})();
