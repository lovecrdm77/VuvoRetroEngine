// What each libretro core is given: the game file as it is, or put in order first.
function prepareRom(rom,system) {
  if (system !== 'md' || rom.length % 0x4000 !== 512) return rom;
  // A Super Magic Drive copier file: 512 bytes of header, then 16 KiB blocks of odd, then even bytes.
  // The same test as RetroCarts (a plain file keeps "SEGA" at 0x100).
  if (String.fromCharCode(...rom.subarray(0x100,0x110)).includes('SEGA') || rom[8] !== 0xaa && rom[9] !== 0xbb &&
      String.fromCharCode(...Array.from({length:8},(_,i) => rom[512+(i % 2 ? 0x80 : 0x2080)+(i >> 1)])).indexOf('SEGA') < 0) return rom;
  const out = new Uint8Array(rom.length-512);
  for (let at = 0; at < out.length; at += 0x4000)
    for (let i = 0; i < 0x2000; i++) { out[at+2*i] = rom[512+at+0x2000+i]; out[at+2*i+1] = rom[512+at+i]; }
  return out;
}
