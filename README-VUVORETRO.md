# VuvoRetro Engine

VuvoRetro Engine is the free, open-source game engine app (`com.gnsoftech.vuvoretro.engine`) that the
VuvoRetro app on Google Play hands games to. It plays games from files the user owns; it ships no games.

This repository is [PPSSPP](https://github.com/hrydgard/ppsspp) (commit `cac5340fd5f1d83e157105653aeb2af7469fb6d6`,
GPL-2.0-or-later) with the VuvoRetro additions. Because the app also carries bsnes, BlastEm and Geargrafx (GPL-3.0-or-later),
the app as a whole is distributed under **GPL-3.0-or-later**. Each third-party component keeps its own licence;
the full notices are shown in the app and are in `android/vuvoengine/assets/player/*notices.js`.

## What VuvoRetro adds

| Path | What it is |
|---|---|
| `android/build.gradle.kts` | product flavor `vuvoengine` (arm64-v8a, minSdk 26) and its source set |
| `android/vuvoengine/AndroidManifest.xml` | own launcher and play activities; PPSSPP's activity is not exported; network, camera, microphone and location permissions removed |
| `android/vuvoengine/java/` | `EngineActivity` (receives a game), `PlayerActivity` (WebView play screen), `PspActivity` and `PspCore` (the same play screen over PPSSPP), `CheckService`, `SaveBackup` (saves to and from one ZIP file through the system file picker) |
| `android/vuvoengine/psp-native/` | `VuvoPsp`: what the PSP play screen asks of PPSSPP (pause, save states, buttons, picture place) |
| `UI/EmuScreen.cpp`, `CMakeLists.txt` | changed 2026-12-19: calls into `VuvoPsp`, so PPSSPP's pause menu and error prompt stay closed under the VuvoRetro play screen |
| `android/jni/app-android.cpp`, `android/jni/OboeContext.cpp` | changed 2026-12-21: under the VuvoRetro play screen, sound starts and stops with the game and fades out instead of clicking |
| `android/src/org/ppsspp/ppsspp/PpssppActivity.java` | changed 2026-12-21: `updateSystemUiVisibility` is protected, so `PspActivity` can keep the status bar upright |
| `android/vuvoengine/web/` | play page and save backup page sources |
| `android/vuvoengine/web/skins/`, `web/skins.css` | the scenery behind the play screen, one upright and one sideways for each machine; made for VuvoRetro with an image model (OpenAI gpt-image-2.6-sunburst) from our own descriptions, no third-party art; same licence as the rest of this app |
| `android/vuvoengine/assets/player/` | the play screen exactly as shipped (filled by `sync-player.cjs`), including the WebAssembly engines |
| `android/vuvoengine/jniLibs/arm64-v8a/libvuvosnes.so` | native bsnes, built from `android/vuvoengine/snes-native/` |
| `android/vuvoengine/snes-native/` | source for the native SNES engine: VuvoRetro glue (`vuvo/`, `native/`) and `bsnes-11fa5e7.patch`, the changes to bsnes at upstream commit `11fa5e7` (https://github.com/bsnes-emu/bsnes) |
| `android/vuvoengine/jniLibs/arm64-v8a/libvuvo{md,pce,psx,msx,apple,dos,cores}.so` | BlastEm, Geargrafx, PCSX ReARMed, blueMSX, AppleWin, DOSBox Pure and the door to them, built from `android/vuvoengine/cores-native/` |
| `android/vuvoengine/jniLibs/arm64-v8a/libvuvonds.so` | melonDS, built from `android/vuvoengine/cores-native/nds/` |
| `android/vuvoengine/cores-native/` | source of that door, the build scripts of these engines and a test program |
| `Windows/VuvoRetro/` | source of the Windows engine program (not part of the Android app); `AppleClock.h` there is used by both |

Everything else is upstream PPSSPP, unchanged.

## Engines and where their source is

- PSP: PPSSPP — this repository.
- SNES: bsnes — upstream `bsnes-emu/bsnes` at `11fa5e7` plus `snes-native/bsnes-11fa5e7.patch`.
- Mega Drive / Genesis: BlastEm, unmodified — https://github.com/libretro/blastem at `b910633a2564a167939891c1c66b8b8de0c6f22f`.
- PC Engine / TurboGrafx-16: Geargrafx, unmodified — https://github.com/drhelius/Geargrafx/tree/54476cf109e836ef2c38b3c3c9fa8759f68fb5ce.
- PlayStation: PCSX ReARMed (GPL-2.0-or-later), unmodified — https://github.com/libretro/pcsx_rearmed at `e18c57469424764a191275868fa292da5899cb42`. No BIOS file is included or used.
- MSX: parts of blueMSX (GPL-2.0-or-later), unmodified — https://github.com/libretro/blueMSX-libretro at `75de53a` — with emu2413 (MIT), the free C-BIOS and our own files in `android/vuvoengine/cores-native/msx/`.
- Apple II: parts of AppleWin (GPL-2.0-or-later), without its ROMs; `apple2/build.sh` makes two small changes in its build copy (a counter of disk reads in `Disk.cpp`, a speech chip that sleeps while silent in `SSI263.h` and `SSI263.cpp`) — https://github.com/audetto/AppleWin at `b218caa6e7fb941d51a92280d26487cf91e9c5cd` — with our own files in `android/vuvoengine/cores-native/apple2/`.
- DOS: DOSBox Pure (GPL-2.0-or-later), unmodified — https://github.com/schellingb/dosbox-pure at `a4a0bab7f8931433588f2fcad9045c85b277373d` — with our own files in `android/vuvoengine/cores-native/dos/`.
- Arcade: MAME 0.244 WebAssembly build, unmodified — https://github.com/mamedev/mame/tree/mame0244 and
  https://github.com/jeffreyhockema/mame-wasm-build/releases/tag/mame0244-build27.
- GBA: mGBA (MPL-2.0) — https://github.com/mgba-emu/mgba/tree/c034660f007c543233f1cadeb0ca13c71afd8f41,
  built with https://github.com/wasm-gaming/mGBA-wasm/tree/feb5056a1980c41aa2f7262faea4aabb70f2cb59.
- NES: binjnes — https://github.com/binji/binjnes/tree/e2f5871a28ff189daa82b70be9324a42e2aaf9fd.
- Master System / Game Gear: TotalSMS (MIT) — https://github.com/ITotalJustice/TotalSMS/tree/8b51c351bc99677d0262d93c5ea575722071e17b.
- NDS: melonDS 1.1 (GPL-3.0-or-later) — https://github.com/melonDS-emu/melonDS/tree/b86390e4428bf38ce4c1ce0e9ca446d6d25955e8. ARM64 JIT, software renderer and the included FreeBIOS. The Android port and build instructions are in android/vuvoengine/cores-native/nds/.
- NDS fallback on devices without the native bridge: SkyEmu (MIT) — https://github.com/skylersaleh/SkyEmu/tree/e339dc73ef72f2a941c2d75b288ef90c47ecbcbf.

## Interface

`com.gnsoftech.vuvoretro.engine.action.PLAY` to `EngineActivity`: data is a `content://` URI of one game file
(with read permission), extra `com.gnsoftech.vuvoretro.engine.extra.SYSTEM` is the system id
(`psp`, `snes`, `gba`, `gb`, `gbc`, `nes`, `sms`, `gg`, `md`, `pce`, `psx`, `nds`, `arcade`, `msx`, `apple2`, `dos`). All open
the same play screen; for PSP it lies over PPSSPP's picture. More files (arcade parents, system ROMs, further discs) come as
ClipData, at most 128 in all. `CheckService` answers the VuvoRetro app whether a file starts and shows a picture.

## Build

Needs JDK 21, Android SDK platform 37 and NDK 29.0.14206865.

```
gradlew -PANDROID_VERSION_CODE=6 -PANDROID_VERSION_NAME=1.1.0 :android:assembleVuvoengineDebug
```

Release builds are signed when `RELEASE_STORE_FILE`, `RELEASE_STORE_PASSWORD`, `RELEASE_KEY_ALIAS` and
`RELEASE_KEY_PASSWORD` are given as Gradle properties (`:android:bundleVuvoengineRelease`).
The native SNES library is rebuilt with `android/vuvoengine/snes-native/native/build.sh` (Android NDK, arm64) against a
bsnes checkout at `11fa5e7` with the patch applied. The other native engines: `android/vuvoengine/cores-native/README.md`.
The scripts read the places of the tools from `ANDROID_NDK`, `NDK`, `ANDROID_NDK_ROOT` and `EMSDK`.
