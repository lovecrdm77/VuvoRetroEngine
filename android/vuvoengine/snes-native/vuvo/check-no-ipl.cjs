'use strict';
// Fails if the 64-byte SPC700 boot ROM sequence from bsnes' resources.hpp appears anywhere in the
// given files. Compares literal by literal; never writes the sequence out.
const fs = require('fs'), path = require('path');
const res = fs.readFileSync(path.join(__dirname, '../bsnes-src/bsnes/target-libretro/resources.hpp'), 'utf8');
const at = res.indexOf('iplrom[64] = {');
if (at < 0) throw Error('boot ROM array not found');
const literal = /0x[0-9a-f]+|\d+/gi; literal.lastIndex = res.indexOf('{', at) + 1;
const end = res.indexOf('}', literal.lastIndex);
let bad = 0;
for (const file of process.argv.slice(2)) {
  const bytes = fs.readFileSync(file);
  literal.lastIndex = res.indexOf('{', at) + 1;
  let positions = null;
  for (let i = 0; i < 64; i++) {
    const m = literal.exec(res);
    if (!m || m.index > end) throw Error('short boot ROM array');
    const v = Number(m[0]);
    if (!positions) { positions = []; for (let p = 0; p + 64 <= bytes.length; p++) if (bytes[p] === v) positions.push(p); }
    else positions = positions.filter(p => bytes[p + i] === v);
  }
  console.log(path.basename(file), positions.length ? 'CONTAINS boot ROM' : 'clean');
  if (positions.length) bad++;
}
process.exit(bad ? 1 : 0);
