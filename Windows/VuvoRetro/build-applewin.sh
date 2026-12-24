#!/bin/bash
# AppleWin as a DLL for this engine, from its own source with the changes of applewin.cjs.
# usage: MINGW=<WinLibs x64 UCRT GCC 16 folder> build-applewin.sh <empty work folder> <output DLL> [local clone of AppleWin]
set -e
here=$(cd "$(dirname "$0")" && pwd)
work=$1 out=$2 from=${3:-https://github.com/audetto/AppleWin}
commit=b218caa6e7fb941d51a92280d26487cf91e9c5cd
mkdir -p "$work" "$(dirname "$out")"
work=$(cd "$work" && (pwd -W 2>/dev/null || pwd))
if [ ! -d "$work/source" ]; then
  git clone -q "$from" "$work/source"
  git -C "$work/source" checkout -q $commit
  node "$here/applewin.cjs" "$work/source"
fi
export PATH="$MINGW/bin:$PATH" TMP="$work" TEMP="$work" TMPDIR="$work"
cmake -S "$work/source" -B "$work/build" -G Ninja -DBUILD_LIBRETRO=ON -DENABLE_NETWORKING=OFF -DCMAKE_BUILD_TYPE=Release \
  -DCMAKE_SHARED_LINKER_FLAGS=-static -DCMAKE_C_COMPILER=gcc -DCMAKE_CXX_COMPILER=g++ \
  "-DCMAKE_CXX_FLAGS=-Wno-deprecated-declarations -Wno-unknown-attributes -Wno-error=format" > "$work/cmake.log" 2>&1 || { tail -5 "$work/cmake.log"; exit 1; }
cmake --build "$work/build" --target applewin_libretro > "$work/build.log" 2>&1 || { grep -m 12 -i "error" "$work/build.log"; exit 1; }
strip -s "$(find "$work/build" -name applewin_libretro.dll)" -o "$out"
sha256sum "$out"
