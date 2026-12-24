#!/bin/bash
# libvuvomsx.so: the parts of blueMSX named in upstream.txt, unchanged, with emu2413 and the files here.
# usage: build.sh <bluemsx tree> <emu2413 tree> <out folder> <ymfm tree>   (needs Node for the two tables)
#   blueMSX 75de53a  https://github.com/libretro/blueMSX-libretro
#   emu2413 cfcf0386c8bc1eba283cd032c5e27e75ee10d94d  https://github.com/digital-sound-antiques/emu2413
# blueMSX's V9938.c/h, YM2413, YMF262/278, Y8950, YM2151 and the two files of recorded voices are not
# used: their terms do not go with the GPL or the recordings are not free. The copy below holds
# only what is used, so that #include "V9938.h" and "YM2413.h" cannot find theirs.
set -e
HERE=$(cd "$(dirname "$0")" && pwd) SRC=$(cd "$1/Src" && pwd) FM=$(cd "$2" && pwd); mkdir -p "$3"; OUT=$(cd "$3" && pwd)
YM=$(cd "$4/src" && pwd)
NDK=${ANDROID_NDK:?Set ANDROID_NDK to the folder of Android NDK 29.0.14206865} HOST=${NDK_HOST:-windows-x86_64}; B=$NDK/toolchains/llvm/prebuilt/$HOST/bin
W=$OUT/msx-obj; rm -rf "$W"; mkdir -p "$W/src" "$W/gen" "$W/o"
U=$(cygpath -m "$(dirname "$SRC")" 2>/dev/null || dirname "$SRC"); G=$(cygpath -m "$W/gen" 2>/dev/null || echo "$W/gen")
T=$(cygpath -m "$HERE/tables.cjs" 2>/dev/null || echo "$HERE/tables.cjs")
node "$T" "$U" "$G"
cd "$W"; mkdir Common; cp "$SRC/Common/MsxTypes.h" Common/; echo "typedef void* unzFile;" > src/unzip.h; mkdir src/streams; touch src/streams/file_stream_transforms.h
while read -r f; do f=${f%$'\r'}; cp "$SRC/$f" src/; done < "$HERE/upstream.txt"
(cd "$SRC" && find Arch Bios Board Common Debugger Emulator Input IoDevice Language Media Memory SoundChips Utils VideoChips VideoRender Z80 -name '*.h') |
	grep -v -i 'V9938\.h\|YM2413\|YMF2\|Fmopl\|ym2151\|Ymdeltat\|VLM5030\|Samples\.h' | while read -r f; do cp "$SRC/$f" src/; done
cp "$SRC/SoundChips/YM2413.h" "$FM/emu2413.c" "$FM/emu2413.h" "$HERE"/*.c "$HERE"/*.h src/
export CC="$B/clang --target=aarch64-linux-android26" CF="-O3 -std=gnu11 -fPIC -fno-strict-aliasing -fwrapv -w -Wno-error=incompatible-function-pointer-types -Wno-error=int-conversion -fvisibility=hidden -ffunction-sections -fdata-sections -D__LIBRETRO__ -DSINGLE_THREADED -DVIDEO_COLOR_TYPE_RGB565 -DZ80_CUSTOM_CONFIGURATION -DVUVO_OPLL_GAIN=${GAIN:-9} -Isrc -Igen"
ls src/*.c | xargs -P "${JOBS:-6}" -I{} bash -c '$CC $CF -c {} -o o/$(basename {} .c).o'
cp "$YM"/ymfm*.h "$YM"/ymfm*.ipp "$YM"/ymfm_{opl,adpcm,pcm}.cpp "$HERE"/audio.cpp src/
CXX="$B/clang++ --target=aarch64-linux-android26"
for f in src/*.cpp; do
	$CXX ${CF/-std=gnu11/-std=c++17} -c "$f" -o "o/$(basename "$f" .cpp).o"
done
$CXX -shared -static-libstdc++ -Wl,--exclude-libs,ALL -O2 -o "$OUT/libvuvomsx.so" o/*.o -Wl,-soname,libvuvomsx.so -Wl,-Bsymbolic -Wl,--gc-sections -Wl,--no-undefined -Wl,--error-limit=0 \
	-Wl,-z,max-page-size=16384 -Wl,--pack-dyn-relocs=android -lm
"$B/llvm-strip" --strip-unneeded "$OUT/libvuvomsx.so"
ls -l "$OUT/libvuvomsx.so"
