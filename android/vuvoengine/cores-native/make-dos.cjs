// Writes test games of our own for the PC (DOS): make-dos.cjs <folder>. own.zip is played by "cores-test dos own";
// the others hold programs under names as games have them; names.txt tells which one must start ("-" = the player chooses).
'use strict';
const fs = require('fs'), path = require('path'), zlib = require('zlib');
const dir = process.argv[2];
if (!dir) throw Error('usage: node make-dos.cjs <folder>');
fs.mkdirSync(dir,{recursive:true});
// A little assembler: numbers are bytes, 'x:' is a place, '>x' a short jump to it, '<x' a long one, '=x' its address.
function com(...code) {
  const size = v => typeof v === 'number' ? 1 : v.endsWith(':') ? 0 : v[0] === '>' ? 1 : 2, at = {}, out = [];
  let n = 0;
  for (const v of code) { if (typeof v === 'string' && v.endsWith(':')) at[v.slice(0,-1)] = n; n += size(v); }
  for (const v of code) {
    if (typeof v === 'number') { out.push(v); continue; }
    if (v.endsWith(':')) continue;
    const to = at[v.slice(1)], d = to-out.length-size(v);
    if (to === undefined || v[0] === '>' && (d < -128 || d > 127)) throw Error('bad jump '+v);
    if (v[0] === '>') out.push(d & 255);
    else { const a = v[0] === '=' ? to+0x100 : d; out.push(a & 255,a >> 8 & 255); }
  }
  return Buffer.from(out);
}
// The whole screen in colour n of the PC. Space: the next colour. Up: four on. S: write the colour to SAVE.DAT,
// which is read at the start. Left mouse button: a white block in the corner. Esc: back to DOS.
const game = n => com(0xb8,0x13,0,0xcd,0x10, 0xb8,0,0xa0,0x8e,0xc0,
  0xb8,0,0x3d,0xba,'=name',0xcd,0x21, 0x72,'>none', 0x89,0xc3,0xb4,0x3f,0xb9,1,0,0xba,'=count',0xcd,0x21, 0xb4,0x3e,0xcd,0x21,
  'none:',0x31,0xc0,0xcd,0x33,
  'loop:',0xba,0xda,3,'a:',0xec,0xa8,8,0x75,'>a','b:',0xec,0xa8,8,0x74,'>b',
  0xa0,'=count',0x3a,6,'=shown',0x74,'>mouse',0xa2,'=shown',0x88,0xc4,0x31,0xff,0xb9,0,0x7d,0xf3,0xab,  // filled only when it changes: that takes most of a picture
  'mouse:',0xb8,3,0,0xcd,0x33,0xa0,'=count',0xf6,0xc3,1,0x74,'>block',0xb0,15,'block:',0x88,0xc4,
  0xbe,16,0,0x31,0xff,'row:',0xb9,8,0,0xf3,0xab,0x81,0xc7,0x30,1,0x4e,0x75,'>row',
  0xb4,1,0xcd,0x16,0x75,'>key',0xe9,'<loop','key:', 0xb4,0,0xcd,0x16,
  0x80,0xfc,0x48,0x75,'>space',0x80,6,'=count',4,
  'space:',0x3c,0x20,0x75,'>save',0xfe,6,'=count',
  'save:',0x3c,0x73,0x75,'>esc',0xb4,0x3c,0x31,0xc9,0xba,'=name',0xcd,0x21,0x89,0xc3,0xb4,0x40,0xb9,1,0,0xba,'=count',0xcd,0x21,0xb4,0x3e,0xcd,0x21,
  'esc:',0x3c,0x1b,0x74,'>end',0xe9,'<loop','end:',0xb8,3,0,0xcd,0x10,0xb8,0,0x4c,0xcd,0x21,
  'count:',n,'shown:',255,'name:',...Buffer.from('SAVE.DAT\0'));
// As heavy as a game of the 486's time: protected mode, where DOSBox gives all the speed it can, and no pause ever.
// Every round is 163 thousand instructions; the number of rounds stands in the first eight dots, four bits each.
const busy = com(0xb8,0x13,0,0xcd,0x10,0xfa, 0x66,0x31,0xc0,0x8c,0xc8,0x66,0xc1,0xe0,4,0x66,0x89,0xc1,
  0xa3,'=code2',0xa3,'=data2',0x66,0xc1,0xe8,0x10,0xa2,'=code4',0xa2,'=data4',
  0x66,0x81,0xc1,'=gdt',0,0,0x66,0x89,0x0e,'=base',0x0f,1,0x16,'=limit',
  0x0f,0x20,0xc0,0x0c,1,0x0f,0x22,0xc0,0xea,'=protected',8,0,
  'protected:',0xb8,0x10,0,0x8e,0xd8,0xb8,0x18,0,0x8e,0xc0,0x66,0x31,0xdb,
  'round:',0x66,0x43,0xb9,0,0x7d,'mix:',0,0xe0,0x30,0xd4,0x42,0x49,0x75,'>mix',
  0xbf,0,0x0a,0xb9,0xd0,7,'draw:',0x26,0x88,5,0x47,0x49,0x75,'>draw',
  0x66,0x89,0xd8,0xbf,0,0,0xb9,8,0,'digit:',0x88,0xc2,0x80,0xe2,15,0x26,0x88,0x15,0x47,0x66,0xc1,0xe8,4,0x49,0x75,'>digit',0xe9,'<round',
  'gdt:',0,0,0,0,0,0,0,0, 0xff,0xff,'code2:',0,0,'code4:',0,0x9a,0,0, 0xff,0xff,'data2:',0,0,'data4:',0,0x92,0,0, 0xff,0xff,0,0,0x0a,0x92,0,0,
  'limit:',31,0,'base:',0,0,0,0);
// A program that says it needs Windows: "MZ", and at 0x80 the mark of the real one.
function windows() {
  const b = Buffer.alloc(0x400);
  b.write('MZ',0,'latin1'); b.writeUInt16LE(0x100,2); b.writeUInt16LE(2,4); b.writeUInt16LE(4,8); b.writeUInt32LE(0x80,0x3c); b.write('PE\0\0',0x80,'latin1');
  com(0xb8,1,0x4c,0xcd,0x21).copy(b,0x40);
  return b;
}
function zip(file,entries) {
  const parts = [], central = [];
  let at = 0;
  for (const [name,data] of entries) {
    const packed = zlib.deflateRawSync(data), n = Buffer.from(name), h = Buffer.alloc(30), c = Buffer.alloc(46), crc = zlib.crc32(data);
    h.writeUInt32LE(0x04034b50,0); h.writeUInt16LE(20,4); h.writeUInt16LE(8,8); h.writeUInt32LE(0x5a21,10); h.writeUInt32LE(crc,14);
    h.writeUInt32LE(packed.length,18); h.writeUInt32LE(data.length,22); h.writeUInt16LE(n.length,26);
    c.writeUInt32LE(0x02014b50,0); c.writeUInt16LE(20,4); h.copy(c,6,4,28); c.writeUInt32LE(at,42);
    parts.push(h,n,packed); central.push(c,n); at += 30+n.length+packed.length;
  }
  const cd = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50,0); end.writeUInt16LE(entries.length,8); end.writeUInt16LE(entries.length,10); end.writeUInt32LE(cd.length,12); end.writeUInt32LE(at,16);
  fs.writeFileSync(path.join(dir,file),Buffer.concat([...parts,cd,end]));
}
zip('own.zip',[['VUVO/SETUP.COM',game(9)],['VUVO/README.COM',game(9)],['VUVO/VUVO.COM',game(1)]]);
zip('busy.zip',[['BUSY.COM',busy]]);
// [title, the program that must start or -, the files]. Sizes in KB behind a colon; w = for Windows.
const cases = [
  ['Commander Keen 4 - Secret of the Oracle (1991)','KEEN4E.EXE',['KEEN4E.EXE:100','ORDER.COM','README.TXT']],
  ['Doom (1993)(id Software)','DOOM.EXE',['DOOM.EXE:700','SETUP.EXE:100','SERSETUP.EXE','IPXSETUP.EXE','DM.EXE:60','DOOM1.WAD']],
  ['Prince of Persia','PRINCE.EXE',['PRINCE/PRINCE.EXE:120','PRINCE/SETUP.EXE','PRINCE/INSTALL.EXE']],
  ['Monkey Island','MONKEY.EXE',['MONKEY/MONKEY.EXE:100','MONKEY/INSTALL.BAT']],
  ['Dune 2','DUNE2.EXE',['DUNE2/DUNE2.EXE:350','DUNE2/SETUP.EXE:60','DUNE2/ONETIME.EXE']],
  ['Civilization','CIV.EXE',['CIV/CIV.EXE:300','CIV/INSTALL.EXE','CIV/MISC.EXE:20']],
  ['Simple','GAME.COM',['GAME.COM','TOOL.EXE:200w']],
  ['Warcraft - Orcs and Humans','WAR.EXE',['WAR/WAR.EXE:900','WAR/SETUP.EXE:200','WAR/DOS4GW.EXE:260']],
  ['Wing Commander','WC.EXE',['WC/WC.EXE:40','WC/INSTALL.EXE','WC/TRANSFER.EXE:30']],
  ['Lemmings','LEMMINGS.BAT',['LEMMINGS.BAT','VGALEMMI.EXE:60','EGALEMMI.EXE:60']],
  ['Zork','-',['ALPHA.COM','BETA.COM']],
  ['Windows only','-',['WINGAME.EXE:400w','SETUP.EXE:100w']],
  ['X-COM - UFO Defense','UFO.BAT',['XCOM/UFO.BAT','XCOM/GEOSCAPE.EXE:500','XCOM/TACTICAL.EXE:600','XCOM/SETSOUND.EXE','XCOM/SOUND/SETUP.EXE']],
  ['Alley Cat','CAT.EXE',['CAT.EXE:55']],
  ['Raptor - Call of the Shadows','RAP.EXE',['RAPTOR/RAP.EXE:400','RAPTOR/SETUP.EXE:90','RAPTOR/RAPHELP.EXE:30']],
];
const lines = [];
cases.forEach(([title,want,files],i) => {
  const name = 'names-'+(i+1)+'.zip';
  zip(name,files.map(f => {
    const [,file,kb = 0,win] = /^([^:]+)(?::(\d+)(w)?)?$/.exec(f), body = win ? windows() : /\.bat$/i.test(file) ? Buffer.from('@echo off\r\npause\r\n') : game(2);
    return [file,Buffer.concat([body,Buffer.alloc(Math.max(0,kb*1024-body.length))])];
  }));
  lines.push(name+'\t'+title+'\t'+want);
});
fs.writeFileSync(path.join(dir,'names.txt'),lines.join('\n')+'\n');
