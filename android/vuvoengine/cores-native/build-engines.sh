#!/bin/bash
# Builds the game engines as they are, without changes to their source (Git Bash on Windows; on Linux
# change HOST and the two programs' names). usage: build-engines.sh <blastem tree> <Geargrafx tree> <pcsx_rearmed tree> <out folder>
#        [<blueMSX tree> <emu2413 tree> [<AppleWin tree> [<dosbox-pure tree> <ymfm tree>]]]   for the MSX, the Apple II and DOS as well (msx/build.sh,
#        apple2/build.sh and dos/build.sh, which name the versions)
#   BlastEm    b910633a2564a167939891c1c66b8b8de0c6f22f  https://github.com/libretro/blastem
#   Geargrafx  54476cf109e836ef2c38b3c3c9fa8759f68fb5ce  https://github.com/drhelius/Geargrafx
#   PCSX ReARMed e18c57469424764a191275868fa292da5899cb42  https://github.com/libretro/pcsx_rearmed
# Needs Android NDK 29.0.14206865 and, for BlastEm's generated CPU files, Python 3.
# Writes <out>/libvuvomd.so, libvuvopce.so, libvuvopsx.so (and libvuvomsx.so, libvuvoapple.so, libvuvodos.so), the files in jniLibs/arm64-v8a.
set -e
SELF=$(cd "$(dirname "$0")" && pwd)/x
MD=$(cd "$1" && pwd) PCE=$(cd "$2" && pwd) PSX=$(cd "$3" && pwd); mkdir -p "$4"; OUT=$(cd "$4" && pwd)
MSX=${5:+$(cd "$5" && pwd)} OPLL=${6:+$(cd "$6" && pwd)} APPLE=${7:+$(cd "$7" && pwd)} DOS=${8:+$(cd "$8" && pwd)}
NDK=${ANDROID_NDK:?Set ANDROID_NDK to the folder of Android NDK 29.0.14206865} HOST=windows-x86_64; B=$NDK/toolchains/llvm/prebuilt/$HOST/bin
PY=${PYTHON:-python3}; J=${JOBS:-6}

cd "$MD"
for k in m68k z80 upd78k2 sh2; do
	d=call; [ $k = z80 ] && d=goto
	[ -s $k.c ] || { "$PY" -X utf8 ./cpu_dsl.py -d $d $k.cpu | tr -d '\r' > $k.c.part && mv $k.c.part $k.c; }
done
for f in rom.db systems.cfg; do
	v=$(echo $f | tr . _)
	sed -e 's/"/\\"/g' -e 's/^\(.*\)$/"\1\\n"/' -e "1s/^\(.*\)\$/const char ${v}_data[] = \1/" -e '$s/^\(.*\)$/\1;/' $f > $f.c
done
export CC="$B/clang.exe --target=aarch64-linux-android26" OBJ=$OUT/md-obj; mkdir -p "$OBJ"
export CF="-O2 -std=gnu99 -fPIC -w -ffunction-sections -fdata-sections -fno-unwind-tables -fno-asynchronous-unwind-tables -DIS_LIB -DDISABLE_NUKLEAR -DNEW_CORE -DNEW_Z80 -DHAVE_UNISTD_H -Ilibchdr/include -Ilibchdr -Ilzma -Ilibchdr/include/dr_libs -I."
printf '%s\n' system genesis vdp io romdb hash xband realtec i2c nor 68kinst disasm m68k sega_mapper multi_game megawifi net \
	serialize terminal config tern util paths gst gen backend mem arena ym2612 ymf262 ym_common psg wave flac vgm event_log \
	render_audio rf5c164 saves jcart gen_player coleco pico_pcm ymz263b segacd lc8951 cdimage chdimage cdd_mcu cd_graphics \
	cdd_fader sft_mapper mediaplayer laseractive upd78k2_dis upd78k2 osd_font pd0178 radica 32x 32x_video sh2 sh2_decode sh7095 \
	sms i8255 korean_sms_multi z80 z80inst libblastem lib_stubs rom.db systems.cfg vfs_file lzma/LzmaDec \
	libchdr/libchdr_bitstream libchdr/libchdr_cdrom libchdr/libchdr_chd libchdr/libchdr_flac libchdr/libchdr_huffman libchdr/zstd_stub \
	zlib/adler32 zlib/compress zlib/crc32 zlib/deflate zlib/gzclose zlib/gzlib zlib/gzread zlib/gzwrite zlib/infback zlib/inffast \
	zlib/inflate zlib/inftrees zlib/trees zlib/uncompr zlib/zutil |
	xargs -P "$J" -I{} bash -c 'o=$OBJ/$(echo {} | tr / -).o; f=; case {} in libchdr/*) f=-fgnu89-inline;; esac; $CC $CF $f -c {}.c -o "$o"'
$CC -shared -O2 -o "$OUT/libvuvomd.so" "$OBJ"/*.o -Wl,-soname,libvuvomd.so -Wl,--version-script=link.T -Wl,-Bsymbolic -Wl,--gc-sections \
	-Wl,--no-undefined -Wl,-z,max-page-size=16384 -Wl,--pack-dyn-relocs=android -lm -llog

W=$(cygpath -m "$PCE" 2>/dev/null || echo "$PCE")/platforms/libretro O=$(cygpath -m "$OUT" 2>/dev/null || echo "$OUT")
"$NDK/ndk-build$([ $HOST = windows-x86_64 ] && echo .cmd)" NDK_PROJECT_PATH=$W APP_BUILD_SCRIPT=$W/jni/Android.mk NDK_APPLICATION_MK=$W/jni/Application.mk \
	APP_ABI=arm64-v8a APP_PLATFORM=android-26 NDK_OUT=$O/pce-obj NDK_LIBS_OUT=$O/pce-libs -j$J > "$OUT/pce.log" 2>&1
cp "$OUT/pce-libs/arm64-v8a/libretro.so" "$OUT/libvuvopce.so"

W=$(cygpath -m "$PSX" 2>/dev/null || echo "$PSX")
"$NDK/ndk-build$([ $HOST = windows-x86_64 ] && echo .cmd)" NDK_PROJECT_PATH=$W APP_BUILD_SCRIPT=$W/jni/Android.mk NDK_APPLICATION_MK=$W/jni/Application.mk \
	APP_ABI=arm64-v8a APP_PLATFORM=android-26 NDK_OUT=$O/psx-obj NDK_LIBS_OUT=$O/psx-libs -j$J > "$OUT/psx.log" 2>&1
cp "$OUT/psx-libs/arm64-v8a/libretro.so" "$OUT/libvuvopsx.so"
"$B/llvm-strip.exe" --strip-unneeded "$OUT/libvuvomd.so" "$OUT/libvuvopce.so" "$OUT/libvuvopsx.so"
[ -z "$MSX" ] || bash "$(dirname "$SELF")/msx/build.sh" "$MSX" "$OPLL" "$OUT" "${9:-$MSX/../ymfm}"
[ -z "$APPLE" ] || bash "$(dirname "$SELF")/apple2/build.sh" "$APPLE" "$OUT"
[ -z "$DOS" ] || bash "$(dirname "$SELF")/dos/build.sh" "$DOS" "$OUT"
ls -l "$OUT"/*.so
