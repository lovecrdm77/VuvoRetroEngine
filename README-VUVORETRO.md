# VuvoRetro Engine

VuvoRetro Engine is the free, open-source game engine app (`com.gnsoftech.vuvoretro.engine`) that the
VuvoRetro app on Google Play hands games to. It plays games from files the user owns; it ships no games.

This repository is [PPSSPP](https://github.com/hrydgard/ppsspp) (commit `cac5340fd5f1d83e157105653aeb2af7469fb6d6`,
GPL-2.0-or-later) with the VuvoRetro additions. Because the app also carries bsnes (GPL-3.0-or-later),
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
| `android/vuvoengine/web/` | play page and save backup page sources |
| `android/vuvoengine/assets/player/` | the play screen exactly as shipped (filled by `sync-player.cjs`), including the WebAssembly engines |
| `android/vuvoengine/jniLibs/arm64-v8a/libvuvosnes.so` | native bsnes, built from `android/vuvoengine/snes-native/` |
| `android/vuvoengine/snes-native/` | source for the native SNES engine: VuvoRetro glue (`vuvo/`, `native/`) and `bsnes-11fa5e7.patch`, the changes to bsnes at upstream commit `11fa5e7` (https://github.com/bsnes-emu/bsnes) |

Everything else is upstream PPSSPP, unchanged.

## Engines and where their source is

- PSP: PPSSPP — this repository.
- SNES: bsnes — upstream `bsnes-emu/bsnes` at `11fa5e7` plus `snes-native/bsnes-11fa5e7.patch`.
- Arcade: MAME 0.244 WebAssembly build, unmodified — https://github.com/mamedev/mame/tree/mame0244 and
  https://github.com/jeffreyhockema/mame-wasm-build/releases/tag/mame0244-build27.
- GBA: mGBA (MPL-2.0) — https://github.com/mgba-emu/mgba/tree/c034660f007c543233f1cadeb0ca13c71afd8f41,
  built with https://github.com/wasm-gaming/mGBA-wasm/tree/feb5056a1980c41aa2f7262faea4aabb70f2cb59.
- NES: binjnes — https://github.com/binji/binjnes/tree/e2f5871a28ff189daa82b70be9324a42e2aaf9fd.
- Master System / Game Gear: TotalSMS (MIT) — https://github.com/ITotalJustice/TotalSMS/tree/8b51c351bc99677d0262d93c5ea575722071e17b.
- NDS: SkyEmu (MIT) — https://github.com/skylersaleh/SkyEmu/tree/e339dc73ef72f2a941c2d75b288ef90c47ecbcbf.

## Interface

`com.gnsoftech.vuvoretro.engine.action.PLAY` to `EngineActivity`: data is a `content://` URI of one game file
(with read permission), extra `com.gnsoftech.vuvoretro.engine.extra.SYSTEM` is the system id
(`psp`, `snes`, `gba`, `gb`, `gbc`, `nes`, `sms`, `gg`, `nds`, `arcade`). All open the same play
screen; for PSP it lies over PPSSPP's picture. More files (arcade parents, BIOS) come as ClipData.

## Build

Needs JDK 21, Android SDK platform 37 and NDK 29.0.14206865.

```
gradlew -PANDROID_VERSION_CODE=3 -PANDROID_VERSION_NAME=1.0.1 :android:assembleVuvoengineDebug
```

Release builds are signed when `RELEASE_STORE_FILE`, `RELEASE_STORE_PASSWORD`, `RELEASE_KEY_ALIAS` and
`RELEASE_KEY_PASSWORD` are given as Gradle properties (`:android:bundleVuvoengineRelease`).
The native SNES library is rebuilt with `android/vuvoengine/snes-native/native/build.sh` (Android NDK, arm64) against a
bsnes checkout at `11fa5e7` with the patch applied.
