// Native bsnes speed test on the phone: bench <rom> [frames]. Prints numbers only:
// "gradius=<0|1> size=<bytes> boot=<0|1> ms_avg=<..> ms_p95=<..> fps_needed=<..>"
#include <chrono>
#include <cstdio>
#include <cstdint>
#include <cstring>
#include <vector>
#include <algorithm>
extern "C" uint8_t* rom_ptr(uint32_t);
extern "C" int boot(int);
extern "C" int tick(uint32_t);
extern "C" double fps();
int main(int argc, char** argv) {
  if(argc < 2) return 2;
  int frames = argc > 2 ? atoi(argv[2]) : 600;
  FILE* f = fopen(argv[1], "rb");
  if(!f) { puts("open=0"); return 1; }
  std::vector<uint8_t> b; uint8_t buf[65536]; size_t n;
  while((n = fread(buf, 1, sizeof buf, f)) > 0) b.insert(b.end(), buf, buf + n);
  fclose(f);
  size_t skip = b.size() % 1024 == 512 ? 512 : 0;
  size_t len = b.size() - skip;
  bool gradius = false;
  for(size_t at : {(size_t)0x7fc0, (size_t)0xffc0}) if(skip + at + 21 <= b.size()) {
    char t[22] = {0}; memcpy(t, &b[skip + at], 21);
    for(char& c : t) if(c >= 'a' && c <= 'z') c -= 32;
    if(strstr(t, "GRADIUS")) gradius = true;
  }
  if(argc > 2 && !strcmp(argv[2], "flag")) { printf("gradius=%d\n", gradius); return 0; }
  uint8_t* p = rom_ptr((uint32_t)len);
  if(!p) { puts("rom=0"); return 1; }
  memcpy(p, b.data() + skip, len);
  if(!boot(0)) { printf("gradius=%d size=%zu boot=0\n", gradius, b.size()); return 1; }
  for(int i = 0; i < 120; i++) tick(0);
  std::vector<double> t;
  for(int i = 0; i < frames; i++) {
    auto a = std::chrono::steady_clock::now();
    tick(i % 120 < 10 ? 0x80 : 0);  // press Start now and then (bit 7)
    t.push_back(std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - a).count());
  }
  double sum = 0; for(double x : t) sum += x;
  std::sort(t.begin(), t.end());
  printf("gradius=%d size=%zu boot=1 ms_avg=%.2f ms_p95=%.2f ms_max=%.2f budget=%.2f\n", gradius, b.size(), sum / t.size(),
    t[t.size() * 95 / 100], t.back(), 1000.0 / fps());
  return 0;
}
