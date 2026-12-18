#!/bin/bash
# Build bsnes (upstream 11fa5e76 + vuvo patches) into one import-light wasm, then Asyncify it.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd); root=$(dirname "$here")
. "$here/env.sh"
S=$root/bsnes-src/bsnes; O=$root/obj; mkdir -p "$O" "$root/out"
CXXF="-std=c++17 -O3 -fno-strict-aliasing -fwrapv -w -DBUILD_PERFORMANCE -DVUVO_SD_ONLY -DVUVO_HLE_IPL -I$S -I$root/bsnes-src"
CF="-O3 -fno-strict-aliasing -fwrapv -w -DGB_INTERNAL -DGB_DISABLE_DEBUGGER -DGB_DISABLE_CHEATS -D_GNU_SOURCE -DGB_VERSION=\"1.0.2\" -DNDEBUG -I$S -I$root/bsnes-src"
jobs=()
for u in emulator/emulator sfc/interface/interface sfc/system/system sfc/controller/controller sfc/cartridge/cartridge \
  sfc/memory/memory sfc/cpu/cpu sfc/smp/smp sfc/dsp/dsp sfc/ppu/ppu sfc/ppu-fast/ppu sfc/expansion/expansion \
  sfc/coprocessor/coprocessor sfc/slot/slot processor/arm7tdmi/arm7tdmi \
  processor/spc700/spc700 processor/wdc65816/wdc65816; do
  jobs+=("cxx $S/$u.cpp $O/$(echo $u | tr / -).o")
done
for c in apu camera rumble display gb joypad mbc memory printer random rewind save_state sgb sm83_cpu timing; do
  jobs+=("cc $S/gb/Core/$c.c $O/gb-$c.o")
done
jobs+=("cc $here/stubs.c $O/stubs.o" "cc $here/libco-vuvo.c $O/libco-vuvo.o" "cxx $here/vuvo.cpp $O/vuvo.o")
compile() {
  set -- $1
  if [ "$1" = cxx ]; then $EMXX $CXXF -c "$2" -o "$3"; else $EMCC $CF -c "$2" -o "$3"; fi
  echo "ok $(basename "$3")"
}
export -f compile; export EMXX EMCC CXXF CF
printf '%s\n' "${jobs[@]}" | nice -n 10 xargs -P "${JOBS:-6}" -I{} bash -c 'compile "{}"'
