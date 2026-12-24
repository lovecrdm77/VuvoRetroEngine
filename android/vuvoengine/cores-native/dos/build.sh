#!/bin/bash
# libvuvodos.so: DOSBox Pure as it is, with the files here.  usage: build.sh <dosbox-pure tree> <out folder>
#   DOSBox Pure a4a0bab7f8931433588f2fcad9045c85b277373d (1.0-preview6)  https://github.com/schellingb/dosbox-pure
set -e
HERE=$(cd "$(dirname "$0")" && pwd) SRC=$(cd "$1" && pwd); mkdir -p "$2"; OUT=$(cd "$2" && pwd)
NDK=${ANDROID_NDK:?Set ANDROID_NDK to the folder of Android NDK 29.0.14206865} HOST=${NDK_HOST:-windows-x86_64}; B=$NDK/toolchains/llvm/prebuilt/$HOST/bin
export W=$OUT/dos-obj; mkdir -p "$W"; cd "$SRC"
cp "$HERE/hooks.h" "$HERE/vuvo.cpp" "$W/"; W=$(cygpath -m "$W" 2>/dev/null || echo "$W"); SRC=$(cygpath -m "$SRC" 2>/dev/null || echo "$SRC")
export CXX="$B/clang++ --target=${TARGET:-aarch64-linux-android26}" CF="-DNDEBUG -O2 -std=c++11 -fPIC -w -fomit-frame-pointer -fexceptions -fvisibility=hidden -ffunction-sections -fdata-sections -pthread -D__LIBRETRO__ -Iinclude -I. -I$SRC"
{ echo "$W/vuvo.cpp"; ls keyb2joypad.cpp src/*.cpp src/*/*.cpp src/*/*/*.cpp; } | xargs -P "${JOBS:-6}" -I{} bash -c '
	f={}; o=$W/$(echo "${f#$W/}" | tr / _).o; more=; [ $f = src/dos/drive_union.cpp ] && more="-include $W/hooks.h"
	[ "$o" -nt "$f" ] && [ "$f" != "$W/vuvo.cpp" ] && [ -z "$more" ] || $CXX $CF $more -c "$f" -o "$o"'
$CXX -shared -O2 -static-libstdc++ -o "$OUT/libvuvodos.so" "$W"/*.o -Wl,-soname,libvuvodos.so -Wl,-Bsymbolic -Wl,--gc-sections -Wl,--no-undefined \
	-Wl,--exclude-libs,ALL -Wl,-z,max-page-size=16384 -Wl,--pack-dyn-relocs=android -llog -lm
"$B/llvm-strip" --strip-unneeded "$OUT/libvuvodos.so"
ls -l "$OUT/libvuvodos.so"
