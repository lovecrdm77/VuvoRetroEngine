// VuvoRetro frontend for bsnes (GPLv3, distributed with its source; see legal/SNES.md).
// The worker copies the game into rom_ptr(), calls boot(), then one tick() per frame.
// Exports follow the VuvoRetro engine contract shared with the other cores:
// video is 512x448 RGBA (512x478 when the game enables the 239-line mode),
// audio is 48 kHz stereo int16, save states use bsnes' synchronized format.
#include <emulator/emulator.hpp>
#if defined(VUVO_DIAG)
#define private public
#endif
#include <sfc/sfc.hpp>
#if defined(VUVO_DIAG)
#undef private
#endif
#include <nall/instance.hpp>
#undef platform  // sfc.hpp maps it to Emulator::platform
using namespace nall;

#include <heuristics/heuristics.hpp>
#include <heuristics/heuristics.cpp>
#include <heuristics/super-famicom.cpp>

#include "boards.hpp"  //boot ROM not included: VUVO_HLE_IPL

#ifndef VUVO_FASTPPU
#define VUVO_FASTPPU true
#endif
#if defined(__wasm__)
#define VR_EXPORT(name) extern "C" __attribute__((export_name(#name)))
#else  // native (Android engine app): plain C symbols
#define VR_EXPORT(name) extern "C" __attribute__((visibility("default")))
#endif

namespace {

constexpr uint Width = 512, Height = 448, OverscanHeight = 478, MaxPairs = 2048;

Emulator::Interface* emulator = nullptr;

uint8_t* romImage = nullptr;
uint romLength = 0;

uint32_t videoOut[Width * OverscanHeight];
bool overscanFrame = false;
#if !defined(__wasm__)
// Native player: the real picture size of the last frame, so the app can send it undoubled.
bool frameWide = false, frameTall = false;
uint frameLines = 224;
#endif
uint32_t diagFrames = 0, diagOr = 0, diagSize = 0;
int16_t audioOut[MaxPairs * 2 + 16];
uint audioPairs = 0;
uint32_t frames = 0;
uint32_t buttons = 0, buttons2 = 0;

uint8_t* stateBuffer = nullptr;
uint stateSize = 0;
uint8_t* sramBuffer = nullptr;
uint sramSize = 0;
bool sramKnown = false;
uint8_t emptyBuffer[16];

uint32_t palette[32768];

struct Game {
  string title, region, manifest;
  vector<uint8_t> program, data, expansion, firmware;
} game;

// Writes go to sramBuffer; the size is learned the first time bsnes saves.
struct SaveFile : vfs::file {
  vector<uint8_t> bytes;
  uint64_t position = 0;
  bool writing = false;
  ~SaveFile() {
    if(!writing) return;
    if(!sramKnown) {
      sramSize = bytes.size();
      sramBuffer = sramSize ? (uint8_t*)calloc(sramSize, 1) : nullptr;
      sramKnown = true;
    }
    if(sramBuffer) memcpy(sramBuffer, bytes.data(), min((uint)bytes.size(), sramSize));
  }
  auto size() const -> uintmax override { return bytes.size(); }
  auto offset() const -> uintmax override { return position; }
  auto seek(intmax offset, index mode) -> void override {
    position = mode == index::absolute ? offset : position + offset;
  }
  auto read() -> uint8_t override { return position < bytes.size() ? bytes[position++] : 0; }
  auto write(uint8_t data) -> void override {
    if(position >= bytes.size()) bytes.resize(position + 1);
    bytes[position++] = data;
  }
};

auto upd(const vector<uint8_t>& firmware, bool program) -> shared_pointer<vfs::file> {
  // uPD7725 / uPD96050 dumps append program then data ROM (heuristics firmware size).
  uint programSize = firmware.size() == 0x2000 ? 0x1800 : firmware.size() == 0xd000 ? 0xc000 : 0;
  if(!programSize) return {};
  if(program) return vfs::memory::file::open(firmware.data(), programSize);
  return vfs::memory::file::open(firmware.data() + programSize, firmware.size() - programSize);
}

struct Program : Emulator::Platform {
  auto open(uint id, string name, vfs::file::mode mode, bool required) -> shared_pointer<vfs::file> override {
    bool read = mode == vfs::file::mode::read;
    if(name == "boards.bml" && read) return vfs::memory::file::open(Boards, sizeof(Boards));
    if(id != SuperFamicom::ID::SuperFamicom) return {};
    if(name == "manifest.bml" && read) return vfs::memory::file::open(game.manifest.data<uint8_t>(), game.manifest.size());
    if(name == "program.rom" && read) return vfs::memory::file::open(game.program.data(), game.program.size());
    if(name == "data.rom" && read) return vfs::memory::file::open(game.data.data(), game.data.size());
    if(name == "expansion.rom" && read) return vfs::memory::file::open(game.expansion.data(), game.expansion.size());
    if(read && name.endsWith(".program.rom")) return upd(game.firmware, true);
    if(read && name.endsWith(".data.rom")) return upd(game.firmware, false);
    if(name == "save.ram") {
      auto file = shared_pointer<SaveFile>::create();
      if(read) {
        if(!sramKnown || !sramBuffer) return {};
        file->bytes.resize(sramSize);
        memcpy(file->bytes.data(), sramBuffer, sramSize);
      } else {
        file->writing = true;
      }
      return file;
    }
    return {};
  }

  auto load(uint id, string name, string type, vector<string> options) -> Emulator::Platform::Load override {
    if(id == SuperFamicom::ID::SuperFamicom) return {id, game.region};
    return {};
  }

  auto videoFrame(const uint16* data, uint pitch, uint width, uint height, uint scale) -> void override {
    // Fast PPU frames are 256 or 512 wide, 240 or 480 tall. Rows 8..231 hold the normal
    // picture; with overscan the picture is rows 1..239.
    overscanFrame = emulator && SuperFamicom::ppu.overscan();
    uint first = overscanFrame ? 1 : 8, lines = overscanFrame ? 239 : 224;
    uint vertical = height >= 480 ? 2 : 1, horizontal = width >= 512 ? 1 : 2;
    pitch >>= 1;
    #if !defined(__wasm__)
    frameWide = horizontal == 1; frameTall = vertical == 2; frameLines = lines;
    #endif
    #if defined(VUVO_DIAG)
    diagFrames++; diagSize = width << 16 | height; diagOr = 0;
    for(uint i = 0; i < pitch * height; i++) diagOr |= data[i];
    #endif
    for(uint y = 0; y < lines * 2; y++) {
      uint sourceRow = vertical == 2 ? first * 2 + y : first + (y >> 1);
      const uint16* line = data + sourceRow * pitch;
      uint32_t* out = videoOut + y * Width;
      if(horizontal == 2) {
        for(uint x = 0; x < 256; x++) out[2 * x] = out[2 * x + 1] = palette[line[x] & 0x7fff];
      } else {
        for(uint x = 0; x < 512; x++) out[x] = palette[line[x] & 0x7fff];
      }
    }
  }

  auto audioFrame(const double* samples, uint channels) -> void override {
    // A frame can run long once when a game switches the picture height mid-frame (the frame
    // event is missed). Keep the first MaxPairs pairs and drop the rest instead of failing.
    if(audioPairs >= MaxPairs) return;
    for(uint c = 0; c < 2; c++) {
      double v = samples[c < channels ? c : 0] * 32768.0;
      audioOut[audioPairs * 2 + c] = (int16_t)(v > 32767 ? 32767 : v < -32768 ? -32768 : floor(v + 0.5));
    }
    audioPairs++;
  }

  auto inputPoll(uint port, uint device, uint input) -> int16 override {
    // bsnes gamepad order: Up Down Left Right B A Y X L R Select Start.
    static const uint32_t bits[12] = {64, 128, 32, 16, 2, 1, 2048, 1024, 512, 256, 4, 8};
    if((port != SuperFamicom::ID::Port::Controller1 && port != SuperFamicom::ID::Port::Controller2) || device != SuperFamicom::ID::Device::Gamepad || input >= 12) return 0;
    return ((port == SuperFamicom::ID::Port::Controller2 ? buttons2 : buttons) & bits[input]) ? 1 : 0;
  }

  auto inputRumble(uint, uint, uint, bool) -> void override {}
};

Program* program = nullptr;

void makePalette() {
  // Linear 5-bit to 8-bit colour (same as the LakeSnes engine it replaces), stored as RGBA bytes.
  for(uint color = 0; color < 32768; color++) {
    uint r = (color >> 10) & 31, g = (color >> 5) & 31, b = color & 31;
    auto expand = [](uint v) -> uint {
      return v << 3 | v >> 2;
    };
    palette[color] = 0xff000000u | expand(b) << 16 | expand(g) << 8 | expand(r);
  }
}

bool loadGame() {
  if(!romImage || romLength < 0x8000) return false;
  vector<uint8_t> rom;
  rom.resize(romLength);
  memcpy(rom.data(), romImage, romLength);
  auto heuristics = Heuristics::SuperFamicom(rom, "game.sfc");
  game = {};
  game.title = heuristics.title();
  game.region = heuristics.videoRegion();
  game.manifest = heuristics.manifest();
  uint offset = 0;
  auto take = [&](vector<uint8_t>& target, uint size) {
    if(!size || offset + size > rom.size()) { offset += size; return; }
    target.resize(size);
    memcpy(target.data(), rom.data() + offset, size);
    offset += size;
  };
  take(game.program, heuristics.programRomSize());
  take(game.data, heuristics.dataRomSize());
  take(game.expansion, heuristics.expansionRomSize());
  take(game.firmware, heuristics.firmwareRomSize());
  if(!game.program) return false;

  emulator->configure("Audio/Frequency", 48000.0);
  emulator->configure("Hacks/PPU/Fast", VUVO_FASTPPU);
  emulator->configure("Hacks/PPU/Deinterlace", true);
  emulator->configure("Hacks/PPU/Mode7/Scale", 1);
  emulator->configure("Hacks/DSP/Fast", true);
  emulator->configure("Hacks/Coprocessor/DelayedSync", true);
  emulator->configure("Hacks/Coprocessor/PreferHLE", true);
  emulator->configure("Hacks/Hotfixes", true);
  #if defined(VUVO_ENTROPY)
  emulator->configure("Hacks/Entropy", VUVO_ENTROPY);  //test switch
  #endif

  // Per-game settings copied from the bsnes libretro core.
  auto& title = game.title;
  if(title == "AIR STRIKE PATROL" || title == "DESERT FIGHTER") emulator->configure("Hacks/PPU/Fast", false);
  if(title == "マーヴェラス") emulator->configure("Hacks/PPU/Fast", false);
  if(title == "SFC クレヨンシンチャン") emulator->configure("Hacks/PPU/Fast", false);
  if(title == "Winter olympics") emulator->configure("Hacks/PPU/Fast", false);
  if(title == "WORLD CUP STRIKER") emulator->configure("Hacks/PPU/Fast", false);
  if(title == "KOUSHIEN_2") emulator->configure("Hacks/DSP/Fast", false);
  if(title == "RENDERING RANGER R2") emulator->configure("Hacks/DSP/Fast", false);
  if(title == "BUBSY II" && game.region == "PAL") emulator->configure("Hacks/DSP/Fast", false);
  if(title == "ADVENTURES OF FRANKEN" && game.region == "PAL") emulator->configure("Hacks/PPU/RenderCycle", 32);
  if(title == "FIREPOWER 2000" || title == "SUPER SWIV") emulator->configure("Hacks/PPU/RenderCycle", 32);
  if(title == "NHL '94" || title == "NHL PROHOCKEY'94") emulator->configure("Hacks/PPU/RenderCycle", 32);
  if(title == "Sugoro Quest++") emulator->configure("Hacks/PPU/RenderCycle", 128);
  if(title == "The Hurricanes") emulator->configure("Hacks/Entropy", "None");
  if(title == "ニチブツ・アーケード・クラシックス") emulator->configure("Hacks/Entropy", "None");

  emulator->unload();
  if(!emulator->load()) return false;
  emulator->connect(SuperFamicom::ID::Port::Controller1, SuperFamicom::ID::Device::Gamepad);
  emulator->connect(SuperFamicom::ID::Port::Controller2, SuperFamicom::ID::Device::Gamepad);
  emulator->power();
  return true;
}

}  // namespace

VR_EXPORT(rom_ptr) uint8_t* rom_ptr(uint32_t length) {
  if(romImage || !length || length > 0x800000) return nullptr;
  romImage = (uint8_t*)malloc(length);
  romLength = romImage ? length : 0;
  return romImage;
}

// boot(platform, ...) — the cartridge layout comes from bsnes' own heuristics.
VR_EXPORT(boot) int boot(int machine) {
  #if defined(__wasm__)
  if(emulator || machine != 0) return 0;
  #else
  // Native: one process runs game after game; vr_unload() clears the last one, the core stays.
  if(machine != 0 || !romImage || stateBuffer) return 0;
  if(!emulator)
  #endif
  {
    makePalette();
    emulator = new SuperFamicom::Interface;
    program = new Program;
    Emulator::platform = program;
  }
  if(!loadGame()) return 0;
  // Learn the battery size (bsnes writes every non-volatile RAM on save).
  emulator->save();
  if(!sramKnown) { sramKnown = true; sramSize = 0; }
  stateSize = SuperFamicom::system.serializeSize(true);
  stateBuffer = stateSize ? (uint8_t*)malloc(stateSize) : nullptr;
  return stateBuffer ? 1 : 0;
}

extern "C" void vr_second(uint32_t value) { buttons2 = value & 4095; }
VR_EXPORT(tick) int tick(uint32_t mask) {
  if(!emulator || mask > 4095) return 0;
  buttons = mask;
  audioPairs = 0;
  // When a game changes the picture height mid-frame, bsnes can end two frames a few lines
  // apart with no sound in between; run on to the next frame end in that case.
  for(uint n = 0; n < 4; n++) {
    emulator->run();
    if(audioPairs) break;
  }
  frames++;
  return (int)audioPairs;
}

VR_EXPORT(fps) double fps() {
  return SuperFamicom::system.region() == SuperFamicom::System::Region::PAL
    ? 21281370.0 / 425568.0 : 21477272.0 / 357366.0;
}
VR_EXPORT(overscan) int overscan() { return overscanFrame ? 1 : 0; }
VR_EXPORT(frame_number) uint32_t frame_number() { return frames; }
VR_EXPORT(video_ptr) uint32_t* video_ptr() { return videoOut; }
VR_EXPORT(audio_ptr) int16_t* audio_ptr() { return audioOut; }
VR_EXPORT(state_ptr) uint8_t* state_ptr() { return stateBuffer; }
VR_EXPORT(state_size) uint32_t state_size() { return stateSize; }
VR_EXPORT(sram_ptr) uint8_t* sram_ptr() { return sramBuffer ? sramBuffer : emptyBuffer; }
VR_EXPORT(sram_size) uint32_t sram_size() { return sramSize; }

VR_EXPORT(save) int save() {
  if(!emulator) return 0;
  auto s = emulator->serialize(true);
  if(s.size() != stateSize) return 0;
  memcpy(stateBuffer, s.data(), stateSize);
  emulator->save();
  return 1;
}

// Restore battery RAM: reload the cartridge so bsnes reads save.ram from sramBuffer.
VR_EXPORT(load_battery) int load_battery() {
  if(!emulator) return 0;
  return loadGame() ? 1 : 0;
}

VR_EXPORT(load) int load() {
  if(!emulator || !loadGame()) return 0;
  serializer s(stateBuffer, stateSize);
  return emulator->unserialize(s) ? 1 : 0;
}

#if !defined(__wasm__)
// Native only: forget the current game so the next rom_ptr()/boot() can start another.
VR_EXPORT(vr_unload) void vr_unload() {
  if(emulator) emulator->unload();
  free(romImage); romImage = nullptr; romLength = 0;
  free(stateBuffer); stateBuffer = nullptr; stateSize = 0;
  free(sramBuffer); sramBuffer = nullptr; sramSize = 0; sramKnown = false;
  frames = 0; buttons = buttons2 = 0; audioPairs = 0; overscanFrame = false;
  game = {};
}
// Last frame's picture: bit 0 = 512 wide (else 256), bit 1 = interlaced rows, bits 8+ = lines.
VR_EXPORT(vr_shape) uint32_t vr_shape() { return (frameWide ? 1 : 0) | (frameTall ? 2 : 0) | frameLines << 8; }
#endif

// Diagnostics for the local test harness (no effect on emulation).
#if defined(VUVO_DIAG)
VR_EXPORT(vr_debug) uint32_t vr_debug(int which) {
  switch(which) {
  case 0: return SuperFamicom::cpu.r.pc.d;
  case 1: return (uint32_t)SuperFamicom::cpu.clock;
  case 2: return (uint32_t)SuperFamicom::smp.clock;
  case 3: return SuperFamicom::cpu.r.wai | SuperFamicom::cpu.r.stp << 1;
  case 4: return game.program.size();
  case 5: return SuperFamicom::ppu.vcounter();
  case 6: return SuperFamicom::smp.r.pc.w;
  #if defined(VUVO_HLE_IPL)
  case 20: return SuperFamicom::smp.hle.phase | SuperFamicom::smp.hle.ack << 8 | SuperFamicom::smp.hle.destination << 16;
  case 21: return SuperFamicom::smp.io.apu0 | SuperFamicom::smp.io.apu1 << 8 | SuperFamicom::smp.io.apu2 << 16 | SuperFamicom::smp.io.apu3 << 24;
  #endif
  case 16: return SuperFamicom::smp.io.cpu0 | SuperFamicom::smp.io.cpu1 << 8 | SuperFamicom::smp.io.cpu2 << 16 | SuperFamicom::smp.io.cpu3 << 24;
  case 17: return (uint32_t)SuperFamicom::scheduler.mode | SuperFamicom::scheduler.desynchronized << 4;
  case 18: return (uint32_t)(SuperFamicom::smp.clock >> 32);
  case 19: return (uint32_t)SuperFamicom::cpu.r.a.w;
  case 13: return diagFrames;
  case 14: return diagOr;
  case 15: return diagSize;
  case 7: return SuperFamicom::smp.portRead(0) | SuperFamicom::smp.portRead(1) << 8;
#if defined(VUVO_DIAG)
  case 9: return SuperFamicom::cpu.io.autoJoypadPoll | SuperFamicom::cpu.status.autoJoypadCounter << 8 | SuperFamicom::ppu.vdisp() << 16;
  case 10: return SuperFamicom::cpu.vcounter() | SuperFamicom::cpu.hcounter() << 16;
  case 11: return (uint32_t)SuperFamicom::cpu.counter.cpu;
  case 12: return SuperFamicom::cpu.io.nmiEnable | SuperFamicom::cpu.io.hirqEnable << 2 | SuperFamicom::cpu.io.virqEnable << 3;
#endif
  }
  return 0;
}
#endif
