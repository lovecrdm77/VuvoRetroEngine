#!/bin/bash
# The app's door to the libretro cores: libvuvocores.so and the stand-alone test, NDK 27.
# The cores themselves are built from their own sources (README.md) and copied to ../jniLibs.
set -euo pipefail
cd "$(dirname "$0")"
OUT=${1:?usage: build.sh <output folder outside the source>}
B=${NDK:?Set NDK to the folder of Android NDK 27.2.12479018}/toolchains/llvm/prebuilt/windows-x86_64/bin
CXX="$B/clang++.exe --target=aarch64-linux-android29 -std=c++17 -O2 -Wall -static-libstdc++"
mkdir -p "$OUT"
$CXX -fPIC -shared -Wl,--exclude-libs,ALL -Wl,-soname,libvuvocores.so -Wl,-z,max-page-size=16384 jni.cpp -o "$OUT/libvuvocores.so" -llog -ldl -lz &
$CXX -fPIE -pie test.cpp -o "$OUT/cores-test" -llog -ldl -lz &
wait -n; wait -n
"$B/llvm-strip.exe" --strip-unneeded "$OUT/libvuvocores.so"
ls -la "$OUT"
