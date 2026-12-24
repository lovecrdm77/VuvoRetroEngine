#!/bin/bash
# libvuvoapple.so: the parts of AppleWin named in upstream.txt with the files here.
# usage: build.sh <AppleWin tree> <out folder>
#   AppleWin b218caa6e7fb941d51a92280d26487cf91e9c5cd  https://github.com/audetto/AppleWin
# Not one ROM goes in: the player gives those. AppleWin's wincompat.h, z80emu.cpp, the ZIP and PNG
# libraries and the network are not used; wincompat.h and stubs/ here stand in for them.
set -e
HERE=$(cd "$(dirname "$0")" && pwd) SRC=$(cd "$1" && pwd); mkdir -p "$2"; OUT=$(cd "$2" && pwd)
NDK=${ANDROID_NDK:?Set ANDROID_NDK to the folder of Android NDK 29.0.14206865} HOST=${NDK_HOST:-windows-x86_64}; B=$NDK/toolchains/llvm/prebuilt/$HOST/bin
W=$OUT/apple-obj; rm -rf "$W"; mkdir -p "$W/o" "$W/resource"; cd "$W"
cp "$SRC"/resource/{resource,version}.h resource/
cp -r "$SRC/source" source; cp "$HERE/wincompat.h" source/linux/libwindows/wincompat.h
mkdir yaml; cp "$SRC"/libyaml/src/* "$SRC/libyaml/include/yaml.h" yaml/; rm -f source/z80emu.cpp
cp "$HERE"/*.cpp "$HERE"/*.h source/; cp -r "$HERE/stubs" stubs
cp "$HERE"/../../../../Windows/VuvoRetro/Apple{Clock,Disk}.h source/
sed -i '/^BYTE __stdcall Disk2InterfaceCard::IORead/i unsigned vuvoDiskReads = 0;' source/Disk.cpp
sed -i '/^BYTE __stdcall Disk2InterfaceCard::IORead/,/^}/ { /bool isWOZ = ImageIsWOZ(pImage);/a\
    if ((addr & 15)==12 && pImage && pCard->m_floppyMotorOn && !pCard->m_seqFunc.writeMode) ++vuvoDiskReads;
}' source/Disk.cpp
grep -q '++vuvoDiskReads' source/Disk.cpp
# Wrap only the native speech synth in the private build copy. Leave SC01 alone.
sed -i 's/#include "SSI263Synth.h"/#include "standby.h"/;s/SSI263Synth m_synth;/StandbySynth m_synth;/' source/SSI263.h
sed -i 's/m_synth = SSI263Synth();/m_synth = StandbySynth();/' source/SSI263.cpp
grep -q 'StandbySynth m_synth;' source/SSI263.h
export CXX="$B/clang++ --target=${TARGET:-aarch64-linux-android26} -std=c++17" CC="$B/clang --target=${TARGET:-aarch64-linux-android26}" \
	CF="-O3 -fPIC -w -fno-strict-aliasing -fvisibility=hidden -ffunction-sections -fdata-sections -Istubs -Isource -Isource/linux/libwindows -Isource/Debugger -Iyaml"
YV='-DYAML_VERSION_MAJOR=0 -DYAML_VERSION_MINOR=2 -DYAML_VERSION_PATCH=5 -DYAML_VERSION_STRING="0.2.5"'
for f in yaml/*.c; do $CC $CF $YV -c $f -o o/$(basename $f .c)-yaml.o < /dev/null & done
{ tr -d '\r' < "$HERE/upstream.txt" | grep -v '^#'; ls "$HERE"/*.cpp | xargs -n 1 basename; } | xargs -P "${JOBS:-6}" -I{} bash -c '
	f={}; more=; [ $f = YamlHelper.cpp ] || [ $f = SaveState.cpp ] && more="-include source/states.h"; [ $f = linux/libwindows/winbase.cpp ] && more="-include source/stay.h"
	$CXX $CF $more -c source/$f -o o/${f//\//_}.o'
wait
$CXX -shared -O2 -static-libstdc++ -o "$OUT/libvuvoapple.so" o/*.o -Wl,-soname,libvuvoapple.so -Wl,-Bsymbolic -Wl,--gc-sections -Wl,--no-undefined -Wl,--error-limit=0 \
	-Wl,--exclude-libs,ALL -Wl,-z,max-page-size=16384 -Wl,--pack-dyn-relocs=android -lz -lm
"$B/llvm-strip" --strip-unneeded "$OUT/libvuvoapple.so"
ls -l "$OUT/libvuvoapple.so"
