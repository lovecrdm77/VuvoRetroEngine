// VuvoRetro Engine: JNI door to the bsnes core (GPLv3, see legal/SNES.md).
// One call per page request. Request: op byte, 3 pad bytes, payload. Reply: status byte (0 = ok),
// 3 pad bytes, payload. Every call runs on the same app thread (bsnes keeps global state).
#include <jni.h>
#include <cstdint>
#include <cstring>
#include <vector>
extern "C" {
uint8_t* rom_ptr(uint32_t); int boot(int); int tick(uint32_t); double fps(); uint32_t frame_number();
uint32_t* video_ptr(); int16_t* audio_ptr(); uint8_t* state_ptr(); uint32_t state_size();
uint8_t* sram_ptr(); uint32_t sram_size(); int save(); int load(); int load_battery();
void vr_second(uint32_t); void vr_unload(); uint32_t vr_shape();
}
namespace {
enum { Open = 1, Frame = 2, Save = 3, Load = 4, Reset = 5 };
bool running = false;
void put32(std::vector<uint8_t>& b, size_t at, uint32_t v) { memcpy(&b[at], &v, 4); }
uint32_t get32(const uint8_t* p) { uint32_t v; memcpy(&v, p, 4); return v; }
std::vector<uint8_t> reply(size_t payload) { return std::vector<uint8_t>(4 + payload, 0); }
std::vector<uint8_t> fail() { auto r = reply(0); r[0] = 1; return r; }

std::vector<uint8_t> handle(const uint8_t* q, size_t n) {
  if(n < 4) return fail();
  const uint8_t* p = q + 4; size_t len = n - 4;
  switch(q[0]) {
  case Open: {
    running = false;
    vr_unload();
    if(!len || len > 0x800000) return fail();
    uint8_t* rom = rom_ptr((uint32_t)len);
    if(!rom) return fail();
    memcpy(rom, p, len);
    if(boot(0) != 1) { vr_unload(); return fail(); }
    running = true;
    auto r = reply(8); put32(r, 4, state_size()); put32(r, 8, sram_size()); return r;
  }
  case Frame: {
    if(!running || len < 4) return fail();
    uint32_t mask = get32(p);
    if(mask > 4095) return fail();
    vr_second(len == 40 && get32(p + 4) == 0x32444150 ? get32(p + 8) : 0);
    int pairs = tick(mask);
    // A valid video frame may be silent. Never copy an invalid PCM length.
    if(pairs < 0 || pairs > 2048) pairs = 0;
    uint32_t shape = vr_shape(), lines = shape >> 8;
    bool wide = shape & 1, tall = shape & 2;
    uint32_t w = wide ? 512 : 256, h = tall ? lines * 2 : lines;
    if(lines < 1 || lines > 239) return fail();
    auto r = reply(24 + w * h * 4 + pairs * 4);
    put32(r, 4, w); put32(r, 8, h); put32(r, 12, (uint32_t)pairs); put32(r, 16, frame_number());
    double f = fps(); memcpy(&r[20], &f, 8);
    const uint32_t* video = video_ptr();
    uint32_t* out = (uint32_t*)(r.data() + 28);  // vector data is malloc-aligned; 28 is a multiple of 4
    for(uint32_t y = 0; y < h; y++) {
      const uint32_t* row = video + (tall ? y : y * 2) * 512;
      uint32_t* o = out + y * w;
      if(wide) memcpy(o, row, 512 * 4);
      else for(uint32_t x = 0; x < 256; x++) o[x] = row[x * 2];
    }
    memcpy(r.data() + 28 + w * h * 4, audio_ptr(), pairs * 4);
    return r;
  }
  case Save: {
    if(!running || save() != 1) return fail();
    uint32_t s = state_size(), m = sram_size();
    auto r = reply(8 + s + m); put32(r, 4, s); put32(r, 8, m);
    memcpy(&r[12], state_ptr(), s); if(m) memcpy(&r[12 + s], sram_ptr(), m);
    return r;
  }
  case Load: {
    if(!running || len < 4) return fail();
    uint32_t s = get32(p);
    if(s != state_size() || len != 4 + s + sram_size()) return fail();
    memcpy(state_ptr(), p + 4, s);
    if(sram_size()) memcpy(sram_ptr(), p + 4 + s, sram_size());
    if(load() != 1) { running = false; return fail(); }
    return reply(0);
  }
  case Reset: {
    // Same as a fresh power-on that keeps the battery: save it, then reload the cartridge.
    if(!running || save() != 1) return fail();
    if(load_battery() != 1) { running = false; return fail(); }
    return reply(0);
  }
  }
  return fail();
}
}  // namespace

extern "C" JNIEXPORT jbyteArray JNICALL
Java_com_gnsoftech_vuvoretro_engine_NativeSnes_call(JNIEnv* env, jclass, jbyteArray request, jobjectArray spare, jbyteArray sent) {
  jsize n = request ? env->GetArrayLength(request) : 0;
  std::vector<uint8_t> q(n);
  if(n) env->GetByteArrayRegion(request, 0, n, (jbyte*)q.data());
  auto r = handle(q.data(), q.size());
  // Avoid a new large Android heap allocation on every frame. Exact
  // lengths only: the PCM count and the picture shape can change.
  jbyteArray out = nullptr;
  if(n && q[0] == Frame && spare && r.size() >= 28 && r.size() <= 256*256*4) {
    jsize free = -1;
    for(jsize i = 0; i < env->GetArrayLength(spare); ++i) {
      auto a = (jbyteArray)env->GetObjectArrayElement(spare, i);
      if(!a) { if(free < 0) free = i; continue; }
      if(!env->IsSameObject(a, sent) && env->GetArrayLength(a) == (jsize)r.size()) {
        out = a; break;
      }
      env->DeleteLocalRef(a);
    }
    if(!out && free >= 0) {
      out = env->NewByteArray((jsize)r.size());
      if(!out) return nullptr;
      env->SetObjectArrayElement(spare, free, out);
    }
  }
  if(!out) out = env->NewByteArray((jsize)r.size());
  if(out) env->SetByteArrayRegion(out, 0, (jsize)r.size(), (const jbyte*)r.data());
  return out;
}

extern "C" JNIEXPORT void JNICALL
Java_com_gnsoftech_vuvoretro_engine_NativeSnes_unload(JNIEnv*, jclass) {
  running = false;
  vr_unload();
}

// Keeps the calling thread (the core thread) on the phone's fastest cores. On the A31 the six slow
// cores take up to 40 ms for a busy SNES frame, the two fast ones well under 16 ms (2026-12-18:
// sound broke up in busy scenes). Returns how many cores it kept, 0 when it changed nothing.
#include <sched.h>
#include <cstdio>
extern "C" JNIEXPORT jint JNICALL
Java_com_gnsoftech_vuvoretro_engine_NativeSnes_fastCores(JNIEnv*, jclass) {
  long top = 0, freq[64] = {};
  int cpus = 0;
  for (; cpus < 64; cpus++) {
    char path[96];
    snprintf(path, sizeof path, "/sys/devices/system/cpu/cpu%d/cpufreq/cpuinfo_max_freq", cpus);
    FILE* f = fopen(path, "r");
    if (!f) break;
    if (fscanf(f, "%ld", &freq[cpus]) != 1) freq[cpus] = 0;
    fclose(f);
    if (freq[cpus] > top) top = freq[cpus];
  }
  if (top <= 0) return 0;
  cpu_set_t set;
  CPU_ZERO(&set);
  int kept = 0;
  for (int c = 0; c < cpus; c++) if (freq[c] == top) { CPU_SET(c, &set); kept++; }
  if (kept == 0 || kept == cpus) return 0;  // all cores alike: nothing to choose
  return sched_setaffinity(0, sizeof set, &set) == 0 ? kept : 0;
}
