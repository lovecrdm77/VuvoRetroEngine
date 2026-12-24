// Makes our own test disks for the Apple II: make-apple.cjs <folder> -> vuvo-1.dsk, vuvo-2.dsk, vuvo-3.dsk
// and ask-1.dsk to ask-5.dsk, which want disk 4 after a key and then say DONE.
// Copyright (C) 2026 GNSOFTECH. GPL-3.0-or-later.
// Colour bars above; below them the number of the disk that is in, the last key, the joystick and its
// two buttons. RETURN reads the number from the disk again (through the disk card's own ROM).
const fs = require('fs'), path = require('path');
const out = process.argv[2] || '.';
const code = [], labels = {}, uses = [];
let org = 0x801;
const b = (...v) => code.push(...v);
const L = name => { labels[name] = org + code.length; };
const abs = (op,to) => { if (typeof to === 'string') { uses.push([code.length+1,to,2]); to = 0; } b(op,to & 255,to >> 8); };
const rel = (op,to) => { uses.push([code.length+1,to,1]); b(op,0); };
b(0xa5,0xf9,0xc9,0xa5);           // LDA $F9, CMP #$A5: here again after reading?
rel(0xf0,'again');
b(0xa9,0xa5,0x85,0xf9);
abs(0x20,0xfc58);                 // HOME
abs(0x8d,0xc050); abs(0x8d,0xc053); abs(0x8d,0xc054); abs(0x8d,0xc057);
b(0xa9,0,0x85,0xfa,0xa9,0x20,0x85,0xfb);
L('page'); b(0xa0,0);
L('dot'); b(0x98,0x29,7,0xaa);    // TYA, AND #7, TAX
abs(0xbd,'bars');                 // LDA bars,X
b(0x91,0xfa,0xc8);                // STA ($FA),Y, INY
rel(0xd0,'dot');
b(0xe6,0xfb,0xa5,0xfb,0xc9,0x40);
rel(0xd0,'page');
b(0xa0,0);
L('text'); abs(0xb9,'words'); rel(0xf0,'again'); abs(0x99,0x6d0); b(0xc8); rel(0xd0,'text');
L('again'); abs(0xad,0xc0e8);     // motor off
abs(0xad,0x900); abs(0x8d,0x6d5);
L('loop'); abs(0xad,0xc000); rel(0x10,'stick');
abs(0x2c,0xc010); abs(0x8d,0x6db); abs(0x8d,0xc030);
b(0xc9,0x8d); rel(0xd0,'stick');
b(0xa9,0,0x85,0x26,0x85,0x41,0xa9,9,0x85,0x27,0xa9,1,0x85,0x3d);
abs(0x8d,0x800);
b(0xa2,0x60,0x86,0x2b);
abs(0xad,0xc0e9);                 // motor on
abs(0x4c,0xc65c);                 // read physical sector 1 to $0900, then come back to $0801
L('stick'); b(0xa2,0); abs(0x20,0xfb1e); abs(0x8c,0x6e3);  // PREAD 0
b(0xa0,30,0xa2,0xff,0xca,0xd0,0xfd,0x88,0xd0,0xf8);  // let the other timer run out
b(0xa2,1); abs(0x20,0xfb1e); abs(0x8c,0x6e4);
for (const [from,to] of [[0xc061,0x6e6],[0xc062,0x6e7]]) { abs(0xad,from); b(0x29,0x80,0x4a,0x09,0xb0); abs(0x8d,to); }
abs(0x4c,'loop');
L('bars'); b(0xd5,0xaa,0x2a,0x55,0x7f,0x7f,0,0);
L('words'); for (const c of 'DISK   KEY   STICK') b(c.charCodeAt(0) | 0x80); b(0);
for (const [at,name,size] of uses) {
  const to = labels[name];
  if (size === 2) { code[at] = to & 255; code[at+1] = to >> 8; }
  else { const d = to-(org+at+1); if (d < -128 || d > 127) throw Error('too far: '+name); code[at] = d & 255; }
}
if (code.length > 255) throw Error('too long');
const ask = [];
{
  const put = (...v) => ask.push(...v), words = [...'INSERT DISK 4'].map(c => c.charCodeAt(0) | 0x80), done = [...'DONE: THAT WAS THE ONE'].map(c => c.charCodeAt(0) | 0x80);
  put(0xad,0xe8,0xc0, 0xa5,0xf9,0xc9,0xa5,0xf0,0x1a, 0xa9,0xa5,0x85,0xf9, 0x20,0x58,0xfc);         // first time: HOME
  const from = 0x801;
  let fix = ask.length+3;
  put(0xa2,0,0xbd,0,0,0x9d,0x80,0x04,0xe8,0xe0,words.length,0xd0,0xf5);               // the words
  put(0x4c,0,0); const toWait = ask.length-2;
  while (ask.length < 9+0x1a) put(0xea);
  put(0xad,0xe8,0xc0, 0xad,0x00,0x09, 0xc9,0xb4, 0xf0,0); const toDone = ask.length-1;  // read: the right one?
  const wait = ask.length;
  put(0xad,0,0xc0,0x10,0xfb,0x2c,0x10,0xc0, 0xa9,0,0x85,0x26,0x85,0x41,0xa9,9,0x85,0x27,0xa9,1,0x85,0x3d,0x8d,0,8, 0xa2,0x60,0x86,0x2b,0xad,0xe9,0xc0,0x4c,0x5c,0xc6);
  ask[toDone] = ask.length-toDone-1;
  const fix2 = ask.length+3;
  put(0xa2,0,0xbd,0,0,0x9d,0x80,0x05,0xe8,0xe0,done.length,0xd0,0xf5); const stay = from+ask.length; put(0x4c,stay & 255,stay >> 8);
  for (const [at,list] of [[fix,words],[fix2,done]]) { const to = from+ask.length; ask[at] = to & 255; ask[at+1] = to >> 8; put(...list); }
  ask[toWait] = from+wait & 255; ask[toWait+1] = from+wait >> 8;
}
for (const [name,code_,last] of [['vuvo',code,3],['ask',ask,5]]) for (let n = 1; n <= last; n++) {
  const disk = Buffer.alloc(143360);
  // Sector 0 is the program, all others hold the number. $0800 = 2: the card's ROM reads sector 1 too.
  for (let s = 1; s < 16; s++) disk.fill(0xb0+n,s*256,s*256+256);
  disk[0] = 2;
  Buffer.from(code_).copy(disk,1);
  fs.writeFileSync(path.join(out,`${name}-${n}.dsk`),disk);
}
console.log('program',code.length,'bytes');
