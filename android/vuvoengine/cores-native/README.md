# Mega Drive, PC Engine, PlayStation, MSX, Apple II and DOS engines

`libvuvocores.so` (`jni.cpp`) is VuvoRetro's door to six engines, loaded one at a time through the
libretro interface:

| File | Engine | Upstream | Licence |
|---|---|---|---|
| `libvuvomd.so` | BlastEm | https://github.com/libretro/blastem at `b910633a2564a167939891c1c66b8b8de0c6f22f` | GPL-3.0-or-later |
| `libvuvopce.so` | Geargrafx | https://github.com/drhelius/Geargrafx at `54476cf109e836ef2c38b3c3c9fa8759f68fb5ce` | GPL-3.0-or-later |
| `libvuvopsx.so` | PCSX ReARMed | https://github.com/libretro/pcsx_rearmed at `e18c57469424764a191275868fa292da5899cb42` | GPL-2.0-or-later |
| `libvuvomsx.so` | blueMSX (the parts named in `msx/upstream.txt`, unchanged), emu2413 and the files in `msx/` | https://github.com/libretro/blueMSX-libretro at `75de53a`, https://github.com/digital-sound-antiques/emu2413 at `cfcf0386c8bc1eba283cd032c5e27e75ee10d94d` | GPL-2.0-or-later, MIT |
| `libvuvoapple.so` | AppleWin (the parts named in `apple2/upstream.txt`, without its ROMs, with the standby wrapper in its build copies of SSI263.h and SSI263.cpp) with its libyaml, and the files in `apple2/` | https://github.com/audetto/AppleWin at `b218caa6e7fb941d51a92280d26487cf91e9c5cd` | GPL-2.0-or-later, MIT |
| libvuvonds.so | melonDS 1.1 | https://github.com/melonDS-emu/melonDS at b86390e4428bf38ce4c1ce0e9ca446d6d25955e8, NDS-only port and build.sh in nds/ | GPL-3.0-or-later, FreeBIOS, MIT, BSD and other notices in core-notices.js |
| `libvuvodos.so` | DOSBox Pure, unchanged, with the files in `dos/` | https://github.com/schellingb/dosbox-pure at `a4a0bab7f8931433588f2fcad9045c85b277373d` | GPL-2.0-or-later (parts LGPL, MIT, BSD-3-Clause) |

- `build-engines.sh <blastem> <Geargrafx> <pcsx_rearmed> <out> [<blueMSX> <emu2413> [<AppleWin> [<dosbox-pure> <ymfm>]]]` builds the engines (NDK 29.0.14206865, Python 3 for BlastEm's CPU files).
- `build.sh <out>` builds the door and `cores-test` (NDK 27.2.12479018).
- `cores-test <core> <kind> <game> [picture.ppm]`, run on an arm64 phone in the folder of the engine files, checks
  opening, sound rate, saving, loading and resetting with a game file of your own. It prints numbers only.
- `node make-disc.cjs <folder>` writes two PlayStation discs of our own; `cores-test disc [picture.ppm]`, run in a folder
  with them, checks reading, the fourteen buttons, changing discs, saving and loading on either disc and the memory card.

PlayStation games are read where they are, through files the app opens (`NativeCores.files`): nothing is copied. The
engine's own replacement for the console's BIOS is used; the app never looks for a BIOS file.

An MSX game is handed over as one block: cartridge or disks and the system ROMs the player has (`msx/parts.c`). Without
those ROMs the free C-BIOS inside blueMSX starts cartridges; disks need the player's own ROMs. `msx/machine.c` builds the
computer, `msx/disks.c` is its drive: images stay as they came, what a game writes is kept beside them in its save, and
when a game looks at the same few sectors again because it waits for its next disk, that disk goes in by itself.
For MSX-AUDIO and MoonSound use [ymfm](https://github.com/aaronsgiles/ymfm/tree/7c14828549bcfc0fde5347aa32518eb25386d68b) (BSD-3-Clause).
Pass its checkout as the fourth argument to msx/build.sh, or keep it next to bluemsx as ymfm.
The adapter uses ymfm's OPL, ADPCM and PCM code. No blueMSX OPL code or instrument ROMs are linked.
The player supplies YRW801, optional NMS-1205, FM-PAC, SoundFont or MT-32 data.
VDOS bytes 5–7 select sound, MIDI and graphics. VMSX and VAP2 byte 6 selects the expansion.
The worker saves these choices with the state inside its checksum (VHW1). Old states are still read.
`msx/start.h` starts a game on disk without the player knowing the computer: CTRL is held for the memory of a second drive,
a program that begins with more than 32 columns gets a computer that starts with 40, and on a disk without AUTOEXEC.BAS the
name of the program is typed. The PC program builds the same file into its core.

`node make-msx.cjs <folder>` writes test games of our own; `cores-test msx <1-3> <role>:<file> ...` plays a game of yours
for half a minute and prints numbers only (the variables it knows are in `test.cpp`).

An Apple II game is handed over the same way: its disks and the player's own system ROMs (`apple2/files.cpp`); without those
ROMs nothing starts. `apple2/apple2.cpp` runs AppleWin's machine, `apple2/keys.cpp` is its keyboard and joystick: the pad is
the joystick for a game that reads it and presses keys for any other. `node make-apple.cjs <folder>` writes three test disks
of our own; `cores-test apple own 3:<disk> ... 20:<ROM> ...` checks keys, stick, changing disks, saving and loading with
them, and `cores-test apple 0 <role>:<file> ...` (roles in `apple2/media.h`) plays a disk of yours and prints numbers only.

A DOS game is its ZIP, read where it is like a PlayStation disc. `dos/vuvo.cpp` finds the program that starts the game by the
title, the names and the sizes of its programs; when none stands out, or the player asks for it, DOSBox Pure's own list is
shown. What a game writes is kept in the save, never in the ZIP. `node make-dos.cjs <folder>` writes test games of our own;
`cores-test dos own <zip>` checks keys, the mouse, saving, loading and the list with them.

No firmware, BIOS (but the free C-BIOS) or game is part of these files. The notices of the parts inside are in `web/core-notices.js`.
