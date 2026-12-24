// Same evaluator for offline capture and the short, battery-limited check.
// Inputs are raw game pixels; no strings or identifiers from the library.
(() => {
  function inspect({width:w,height:h,rgba:a},sec,motion=1,hits=1,last=sec) {
    const grid=[], hist=new Map(), rows=[], tiles=new Uint16Array(48);
    let edge=0, dense=0, light=0, peak=0, stripes=0;
    for(let y=0;y<48;y++) {
      let row=0;
      for(let x=0;x<64;x++){
        const i=4*(Math.floor(y*h/48)*w+Math.floor(x*w/64)),r=a[i],g=a[i+1],b=a[i+2];
        const v=(3*r+6*g+b)/10|0,k=(r>>5)*64+(g>>5)*8+(b>>5);
        const count=(hist.get(k)||0)+1;hist.set(k,count);peak=Math.max(peak,count);
        if(v>36){light++;row++}
        const n=grid.length;
        if(x && y && Math.abs(v-grid[n-1])+Math.abs(v-grid[n-64])>90){
          edge++;tiles[(y>>3)*8+(x>>3)]++;
        }
        grid.push(v);
      }
      rows.push(row);if(y && Math.abs(rows[y-1]-row)>20)stripes++;
    }
    const small=[];
    for(let y=0;y<48;y+=4)for(let x=0;x<64;x+=4){
      let sum=0;
      for(let j=0;j<4;j++)for(let i=0;i<4;i++)sum+=grid[(y+j)*64+x+i];
      small.push(sum>>4);
    }
    dense=tiles.filter(n=>n>24).length;
    const spread=1-peak/3072,palette=[...hist.values()].filter(v=>v>5).length;
    const flat=spread<.025||light<28;
    const broken=(dense>=34&&edge>1150)||(motion>.84&&hits===1&&edge>940);
    const text=palette<=3&&spread<.24&&stripes<7;
    const partial=motion>.72&&hits===1;
    const score=spread*Math.min(palette,12)+Math.min(last/32,2.8)+Math.min(2,Math.log2(hits))+
      (motion>.008&&motion<.52?3:0)+(sec>5?1:-2)-(motion>.65?2:0);
    return {small,sec,hits,last,motion,flat,broken,text,partial,score};
  }
  function delta(a,b) {
    let changes=0,sum=0;
    for(let i=0;i<a.length;i++){const v=Math.abs(a[i]-b[i]);sum+=v;if(v>24)changes++}
    return {changed:changes/a.length,mean:sum/a.length};
  }
  function choose(frames) {
    const picks=[];
    for(const row of frames.filter(x=>!x.flat&&!x.broken&&!x.text&&!x.partial&&!x.common&&!x.blocked)
        .sort((a,b)=>b.score-a.score||b.last-a.last)){
      if(!picks.some(p=>delta(row.small,p.small).mean<6))picks.push(row);
      if(picks.length===4)break;
    }
    return picks;
  }
  function observe(list,frame,sec) {
    let x=inspect(frame,sec),prev=list.previous;
    if(prev){
      const motion=delta(x.small,prev.small).changed;
      x=inspect(frame,sec,motion);
      if(motion<.55 && prev.motion>.75)prev.partial=false;
    }
    const same=list.find(p=>delta(x.small,p.small).mean<4);
    if(same){same.hits++;same.last=sec;same.partial=false;same.score+=1/same.hits;same.broken=x.broken;same.motion=Math.min(same.motion,x.motion);list.previous=same;return same}
    list.push(x);list.previous=x;
    return x;
  }
  // Only retain full-resolution pixels for the four current leaders and the last
  // frame (which can become eligible once the next frame has arrived).
  function camera() {
    const rows=[];
    return {
      add(v,sec){
        const x=observe(rows,v,sec);
        const keep=new Set(choose(rows));keep.add(x);
        for(const row of rows)if(!keep.has(row))delete row.frame;
        x.frame={width:v.width,height:v.height,aspect:v.aspect,rgba:new Uint8ClampedArray(v.rgba)};
      },
      best(){return choose(rows.filter(x=>x.frame))[0]?.frame}
    };
  }
  function activity() {
    let start=null,elapsed=0,first,last;
    function phase(playing,now){
      if(start!==null)elapsed+=Math.max(0,now-start);
      start=playing?now:null;
    }
    function time(now){return elapsed+(start===null?0:Math.max(0,now-start))}
    function input(now){
      if(start===null)return;
      last=time(now);
      first??=last;
    }
    return {phase,input,ready(now){return time(now)>=60000 && last-first>=60000}};
  }
  const api={inspect,delta,choose,observe,camera,activity};
  if(typeof module!=='undefined')module.exports=api;
  else globalThis.RetroScenes=Object.freeze(api);
})();
