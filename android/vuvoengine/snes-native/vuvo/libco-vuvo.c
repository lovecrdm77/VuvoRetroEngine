/* VuvoRetro libco backend for WebAssembly (GPLv3 with bsnes; see LICENSE notes).
 *
 * bsnes runs its CPU, sound and video chips as cooperative threads. WebAssembly has no
 * stack switching that works in every browser, so the engine is built with Binaryen
 * Asyncify and co_switch() unwinds the caller into the worker, which rewinds the target.
 * Each thread owns one block: a header, the Asyncify save area and its own C stack.
 * The worker (bsnes-driver) reads the header through the exports below; nothing else
 * crosses the boundary. Save states always use bsnes' synchronized mode, so these
 * blocks are never written into a save file (co_serializable() returns 0).
 */
#include "../bsnes-src/libco/libco.h"
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include <emscripten/stack.h>

#define VR_BLOCK (256 * 1024)
#define VR_SAVE  (128 * 1024)

typedef struct vr_fiber {
  /* 0 */ uint32_t save_current;  /* Asyncify data header: current position */
  /* 4 */ uint32_t save_end;      /* and end of the save area */
  /* 8 */ uint32_t started;
  /* 12 */ uint32_t sp;           /* stack pointer saved when the thread was unwound */
  /* 16 */ uint32_t stack_top;
  /* 20 */ uint32_t magic;
  void (*entry)(void);
  uint8_t* save_area;
} vr_fiber;

#define VR_MAGIC 0x56524631u

static uint8_t main_save[VR_SAVE] __attribute__((aligned(16)));
static vr_fiber main_fiber = {0, 0, 1, 0, 0, VR_MAGIC, 0, main_save};
static vr_fiber* active_fiber = &main_fiber;

__attribute__((import_module("vr"), import_name("co_switch")))
extern void vr_co_switch(vr_fiber* from, vr_fiber* to);

/* Defined in compiler-rt (stack_ops.S). */
extern void _emscripten_stack_restore(uintptr_t sp);

static void vr_init(vr_fiber* f, void (*entry)(void)) {
  uint8_t* base = (uint8_t*)f;
  memset(f, 0, sizeof *f);
  f->magic = VR_MAGIC;
  f->entry = entry;
  f->save_area = base + 64;
  f->stack_top = (uint32_t)(((uintptr_t)base + VR_BLOCK) & ~(uintptr_t)15);
}

cothread_t co_active(void) { return active_fiber; }

cothread_t co_derive(void* memory, unsigned int size, void (*entry)(void)) {
  (void)size;  /* every block is VR_BLOCK bytes (see co_create) */
  if(!memory) return 0;
  vr_init((vr_fiber*)memory, entry);
  return memory;
}

cothread_t co_create(unsigned int size, void (*entry)(void)) {
  (void)size;
  void* memory = aligned_alloc(16, VR_BLOCK);
  if(!memory) return 0;
  return co_derive(memory, VR_BLOCK, entry);
}

void co_delete(cothread_t handle) {
  if(handle && handle != &main_fiber) free(handle);
}

void co_switch(cothread_t handle) {
  vr_fiber* from = active_fiber;
  vr_fiber* to = (vr_fiber*)handle;
  if(to == from) return;
  active_fiber = to;
  from->save_current = (uint32_t)(uintptr_t)from->save_area;
  from->save_end = (uint32_t)(uintptr_t)from->save_area + (from == &main_fiber ? VR_SAVE : VR_SAVE - 64);
  vr_co_switch(from, to);
}

int co_serializable(void) { return 0; }

/* Worker interface. */
__attribute__((export_name("vr_main_fiber"))) uint32_t vr_main_fiber(void) { return (uint32_t)(uintptr_t)&main_fiber; }
__attribute__((export_name("vr_get_sp"))) uint32_t vr_get_sp(void) { return (uint32_t)emscripten_stack_get_current(); }
__attribute__((export_name("vr_set_sp"))) void vr_set_sp(uint32_t sp) { _emscripten_stack_restore(sp); }
__attribute__((export_name("vr_fiber_entry"))) void vr_fiber_entry(vr_fiber* f) {
  f->entry();
  abort();  /* bsnes threads never return */
}
