// Android-only input bridge. Keep the browser build's Gamepad API fallback.
module.exports=(file,s)=>{
 function replace(a,b){if(!s.includes(a))throw Error(file+' changed: '+a);s=s.replace(a,()=>b)}
 if(file==='input.js'){
  replace('      if (document.activeElement === root) {\n        mask |= gamepad(controls);',`      if(globalThis.VuvoPads)mask |= VuvoPads.mask() & controls.mask;
      if (document.activeElement === root) {
        if(!globalThis.VuvoPads)mask |= gamepad(controls);`);
  replace("    listen(root,'keydown',e => {","    listen(root,'keydown',e => {\n      if(globalThis.VuvoPads?.keyboard&&e.code!=='Escape')return;");
 }
 // The controls are bright from the start (owner 2026-12-24): what was .72 was never chosen, only the start value then.
 if(file==='input.js')replace('opacity:num(saved.opacity,0.2,1,0.72)','opacity:num(saved.opacity===0.72 ? 1 : saved.opacity,0.2,1,1)');
 if(file==='mame.js')replace('p2button2:22','p2button2:22,p2button3:20,p2button4:26');
 if(file==='arcade-player.js'){
  replace('held = 0, line','held = 0, held2 = 0, line');
  replace('      held = 0;\n      input.clear();','      held = held2 = 0;\n      input.clear();');
  replace('      if (changed) {',`      const two=(globalThis.VuvoPads?.mask(1)||0)&g.mask&~(K.L|K.R),diff=two^held2;
      if (changed||diff) {`);
  replace('          held = mask;',`          for(const [bit,name] of MAP)if(diff&bit)
            g.session.press(name==='coin1'?'coin2':name==='start1'?'start2':'p2'+name,!!(two&bit));
          held2=two;
          held = mask;`);
 }
 return s
};