(() => {
  'use strict';
  // RetroBootCheck: the short start-screen check of one game, used by the folder scan on PC and by
  // the VuvoRetro Engine app's check service on Android. Needs RetroEngines (cartridges) or
  // RetroProbe (arcade). Nothing leaves the page: the answer is only {ok, reason, frames}.
  const stopped=()=>new DOMException(T("검사를 멈췄습니다."),'AbortError');
  function colored(frame){
    const {width,height,rgba}=frame;
    if(!width||!height||rgba?.length!==width*height*4)return false;
    let light=0,diff=0;
    for(let y=0;y<height;y+=3)for(let x=0;x<width;x+=3){
      const p=4*(y*width+x);
      if (rgba[p]+rgba[p+1]+rgba[p+2]>80)light++;
      const delta=Math.abs(rgba[p]-rgba[0])+Math.abs(rgba[p+1]-rgba[1])+Math.abs(rgba[p+2]-rgba[2]);
      if(delta>40)diff++;
    }
    return light>=24 && diff>=24;
  }
  // Some homebrew and hardware tests render a solid colour until input.
  // Require two distinct, stable responses AND two returns to the original
  // screen. A blank, still or periodically blinking image is not sufficient.
  function responseCheck(){
    let prior,base,first,ok=true;
    const changed=(a,b)=>{
      let n=0;
      for(let i=0;i<a.length;i+=3) if(Math.abs(a[i]-b[i])+Math.abs(a[i+1]-b[i+1])+Math.abs(a[i+2]-b[i+2])>40)n++;
      return n;
    };
    return (frame,{width:w,height:h,rgba})=>{
      if(!ok || frame<76 || frame>126 || !w || !h || rgba?.length!==w*h*4)return false;
      const d=(frame-76)%12;
      if(d!==0 && d!==2)return false;
      const now=new Uint8Array(16*12*3);
      for(let y=0,i=0;y<12;y++)for(let x=0;x<16;x++){
        const p=4*(Math.floor((y+.5)*h/12)*w+Math.floor((x+.5)*w/16));
        now[i++]=rgba[p];now[i++]=rgba[p+1];now[i++]=rgba[p+2];
      }
      if(!d){prior=now;return false;}
      if(changed(prior,now)>0)ok=false;
      if(frame===78)base=now;
      else if(frame===90){first=now;ok &&= changed(base,now)>=32;}
      else if(frame===114)ok &&= changed(base,now)>=32 && changed(first,now)>=32;
      else ok &&= changed(base,now)===0;
      return ok && frame===126;
    };
  }
  // A read cartridge (RetroCarts.read) boots for up to 150 frames: three coloured screens, or a
  // screen that answers the virtual buttons, count as a start.
  async function cart(cart,entry,{signal}={}){
    if(cart.system==='psx')return discs(cart,entry,{signal});
    if(signal?.aborted)throw stopped();
    if(!RetroEngines.inspect(cart.system)?.available)return {ok:false,reason:'engine'};
    const core=await RetroEngines.takeCartridge(cart,entry,{signal});
    const cancel=()=>core.close();
    signal?.addEventListener('abort',cancel,{once:true});
    try{
      let shown=0,frame=0;
      const begin=performance.now(),responds=responseCheck();
      for(frame=1;frame<=150 && shown<3;frame++){
        const mask=frame>=60 && frame<65 ? 8 :
          frame>=82 && frame<92 ? 1 : frame>=106 && frame<116 ? 16 : 0;
        const v=await core.frame(mask);
        if(signal?.aborted)throw stopped();
        if(frame>=12 && !(frame%4) && colored(v))shown++;
        if(responds(frame,v))return {ok:true,frames:frame};
        if(performance.now()-begin>20000)break;
      }
      return shown>=3 ? {ok:true,frames:frame} : {ok:false,reason:'screen',frames:frame};
    }finally{
      signal?.removeEventListener('abort',cancel);core.close();
    }
  }
  // A PlayStation game takes far longer to its first picture: up to 40 seconds of play, 45 of real time.
  async function discs(cart,entry,{signal}={}){
    if(signal?.aborted)throw stopped();
    if(!RetroEngines.inspect(cart.system)?.available)return {ok:false,reason:'engine'};
    let core;
    try{core=await RetroEngines.takeCartridge(cart,entry,{signal});}
    catch(e){if(signal?.aborted)throw stopped();return {ok:false,reason:'header'};}
    const cancel=()=>core.close();
    signal?.addEventListener('abort',cancel,{once:true});
    try{
      let shown=0,frame=0;
      const begin=performance.now();
      for(frame=1;frame<=2400 && shown<3;frame++){
        // Start now and then: some games wait on a plain screen first.
        const v=await core.frame(frame>600 && frame%300<6 ? 8 : 0);
        if(signal?.aborted)throw stopped();
        if(frame>=30 && !(frame%10) && colored(v))shown++;
        if(performance.now()-begin>45000)break;
      }
      return shown>=3 ? {ok:true,frames:frame} : {ok:false,reason:'screen',frames:frame};
    }finally{
      signal?.removeEventListener('abort',cancel);core.close();
    }
  }
  // An assembled arcade set (RetroArcade.assemble): two fresh boots, with and without input.
  async function arcade(game,{signal}={}){
    return RetroProbe.boot(game,{signal});
  }
  globalThis.RetroBootCheck=Object.freeze({cart,arcade});
})();
