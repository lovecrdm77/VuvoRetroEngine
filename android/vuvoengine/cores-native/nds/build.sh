#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-3.0-or-later
# Usage: ANDROID_NDK_ROOT=... ./build.sh <work-dir> [pinned melonDS checkout]
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
: "${ANDROID_NDK_ROOT:?Use Android NDK 27.2.12479018}"
mkdir -p "${1:?Pass a work directory}"
work=$(cd "$1" && pwd)
rev=b86390e4428bf38ce4c1ce0e9ca446d6d25955e8
src=${2:-"$work/melonDS"}
if [[ ! -d "$src" ]]; then
  git clone --depth 1 --branch 1.1 https://github.com/melonDS-emu/melonDS.git "$src"
fi
[[ $(git -C "$src" rev-parse HEAD) == "$rev" ]]
git -C "$src" diff --quiet HEAD --
cmake -S "$src" -B "$work/obj" -G Ninja \
  "-DCMAKE_TOOLCHAIN_FILE=$ANDROID_NDK_ROOT/build/cmake/android.toolchain.cmake" \
  -DANDROID_ABI=arm64-v8a -DANDROID_PLATFORM=android-26 -DANDROID_STL=c++_static \
  -DCMAKE_BUILD_TYPE=Release -DENABLE_JIT=ON -DENABLE_OGLRENDERER=OFF \
  -DENABLE_GDBSTUB=OFF -DBUILD_QT_SDL=OFF -DENABLE_LTO_RELEASE=ON -DENABLE_LTO=OFF "-DCMAKE_CXX_FLAGS_RELEASE=-O3 -DNDEBUG -mtune=cortex-a75 -flto=thin"
cmake --build "$work/obj" --target core -j "${JOBS:-4}"
tools=("$ANDROID_NDK_ROOT"/toolchains/llvm/prebuilt/*/bin)
out="$here/../../jniLibs/arm64-v8a/libvuvonds.so"
mkdir -p "$(dirname "$out")"
# ANDROID and JIT_ENABLED both affect the layout of NDS members.
"${tools[0]}/clang++" --target=aarch64-linux-android26 -std=c++17 -O3 -mtune=cortex-a75 -flto=thin -fwrapv -DNDEBUG -DANDROID -fPIC \
  -DARCHITECTURE_ARM64=1 -DJIT_ENABLED -I"$src/src" -I"$work/obj/src" -I"$src/src/teakra/include" \
  -static-libstdc++ -Wl,--gc-sections -shared -fvisibility=hidden -Wl,-z,max-page-size=16384 \
  -Wl,--exclude-libs,ALL -Wl,--no-undefined "$here/native.cpp" "$here/platform.cpp" \
  "$work/obj/src/libcore.a" "$work/obj/src/teakra/src/libteakra.a" -ldl -lz -llog -o "$work/libvuvonds.so"
"${tools[0]}/llvm-strip" -o "$out" "$work/libvuvonds.so"
