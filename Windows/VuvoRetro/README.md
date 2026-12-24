# VuvoRetro Engine for Windows (x64)

The program that runs the games of VuvoRetro for Windows. It is separate from the library window, which starts it once for
every game. GPL-3.0-or-later.

## Build

From a Visual Studio 2022 or later x64 developer prompt, with SDL3 3.4.22 (the "VC" development archive) extracted:

    set SDL3_ROOT=<folder of SDL3 with include and lib>
    build.cmd <output folder>

`libretro.h` is taken from `../../libretro/libretro-common/include` in the repository, or from this folder in the copy that
comes with the program (add `/I.` to the last `cl` line).

Next to VuvoRetroEngine.exe the program expects

- `Cores/` the DLLs of `cores.json`. That file names the source repository, the revision and the SHA-256 of each one.
- `System/Databases` and `System/Machines` from blueMSX, with C-BIOS as the firmware
- `System/PPSSPP` the data files of PPSSPP

Two cores are changed. `bluemsx.cjs` and `applewin.cjs` apply the changes to a clean checkout of the revision in
`cores.json`; `build-applewin.sh` builds AppleWin.

AppleWin is built without the ROMs of the computer. The library puts the player's own ROM files beside the disks, as
`System/applewin/ii.rom`, `plus.rom`, `iie.rom`, `enhanced.rom`, `letters2.rom`, `lettersE.rom`, `drive.rom` and
`drive13.rom`. Without `drive.rom` and the two files of at least one computer the engine returns 4.

## Run

    VuvoRetroEngine.exe <system> <game file> <save id>

`<system>` is one of the codes in `Engine.cpp` (`gba`, `snes`, `msx` ...). `<game file>` must be a working copy: some cores
write to it. Only the disc of a PSP is opened where it lies; nothing writes to it. `<save id>` is a name in lower-case
hexadecimal. States, battery files and settings are written to `Saves/<system>/<save id>` in the folder named by the
environment variable `VUVO_DATA`, or beside the program's folder.

F1 shows the keys, F5 saves, F8 loads, Alt and Enter change to the full screen, Escape or closing the window ends the
game. On a computer the function keys the machine has (MSX F1 to F5, DOS F1 to F10) belong to the game: there ours are
pressed with Ctrl, and Escape is held for a second. For MSX and Apple II the numeric keypad is the joystick, with 0 and .
as its buttons.

F11 puts a mark on this moment of the game and F12 goes back to the newest one, on every system; pressed again at once,
F12 goes one mark further back. The last three are kept beside the other saves as `mark-<number>.state`. On consoles and
arcade machines / and * of the numeric keypad do the same, unless the player has given them to the game.

A DS game reads the data of its owner and of the wireless adapter when it starts. `Firmware.h` writes that data (no
program of the maker) to `System/nds/firmware.bin` in the folder of the saves, new at every start.

Disks: `<game file>` may be a list (.m3u). A `blank.dsk` at the end of the list is offered as an empty disk to save on.
What a game writes on its disks, and disks the player adds, stay in the folder of the saves. `--disks` is the file window
for adding them; the program starts itself with it.

`--test` as a fourth argument runs 200 steps with a save and a load. `--audio-test` plays a short run without sound.

`--check` plays a game for a minute as fast as it goes, with no window and no sound, and presses its buttons. What came of
it is one line in `check.txt` beside the states: how it ended, how many pictures it showed, whether it still hears the
buttons. `--check-again` goes on in a new process from the moment the first one kept. With the environment variable
`VUVO_CHECK_LONG` it looks for minutes. The exit code is 0, 40 for a game that stopped answering, or the code of the
fault, which is also written to `crash.txt`.
`VUVO_OPTIONS` (`name=value;name=value`) tries options of the core in a check.
Use both only with games and save ids made for testing.
