#!/bin/bash
# Native arm64 bsnes (same sources and flags as the wasm build, real libco) + bench, NDK 27.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd); root=$(dirname "$here")
export TEMP='E:\Build\VuvoRetroSNES\tmp' TMP='E:\Build\VuvoRetroSNES\tmp' TMPDIR='E:\Build\VuvoRetroSNES\tmp'
B=/e/Android/Sdk/ndk/27.2.12479018/toolchains/llvm/prebuilt/windows-x86_64/bin
CXX="$B/clang++.exe --target=aarch64-linux-android29"; CC="$B/clang.exe --target=aarch64-linux-android29"
S=$root/bsnes-src/bsnes; O=$here/obj; mkdir -p "$O"
CXXF="-std=c++17 -O3 -fPIC -fno-strict-aliasing -fwrapv -w -DBUILD_PERFORMANCE -DVUVO_SD_ONLY -DVUVO_HLE_IPL -I$S -I$root/bsnes-src"
CF="-O3 -fPIC -fno-strict-aliasing -fwrapv -w -DGB_INTERNAL -DGB_DISABLE_DEBUGGER -DGB_DISABLE_CHEATS -D_GNU_SOURCE -DGB_VERSION=\"1.0.2\" -DNDEBUG -I$S -I$root/bsnes-src"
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
jobs+=("cc $root/bsnes-src/libco/libco.c $O/libco.o" "cxx $root/vuvo/vuvo.cpp $O/vuvo.o")
compile() {
  set -- $1
  [ -f "$3" ] && [ "$3" -nt "$2" ] && { echo "skip $(basename "$3")"; return; }
  if [ "$1" = cxx ]; then $CXX $CXXF -c "$2" -o "$3"; else $CC $CF -c "$2" -o "$3"; fi
  echo "ok $(basename "$3")"
}
export -f compile; export CXX CC CXXF CF
printf '%s\n' "${jobs[@]}" | nice -n 10 xargs -P "${JOBS:-6}" -I{} bash -c 'compile "{}"'
$CXX -O3 -fPIE -pie -static-libstdc++ "$here/bench.cpp" "$O"/*.o -o "$here/snes-bench"
ls -la "$here/snes-bench"
# The engine app library: same objects plus the JNI door, libc++ linked in and kept private.
$CXX -std=c++17 -O3 -fPIC -c "$here/jni.cpp" -o "$O/jni.o.x"
$CXX -shared -O3 -static-libstdc++ -Wl,--exclude-libs,ALL -Wl,-soname,libvuvosnes.so -Wl,-z,max-page-size=16384 \
  "$O"/*.o "$O/jni.o.x" -o "$here/libvuvosnes.so" -llog
"$B/llvm-strip.exe" --strip-unneeded "$here/libvuvosnes.so"
ls -la "$here/libvuvosnes.so"
