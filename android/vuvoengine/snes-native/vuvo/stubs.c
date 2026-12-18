/* VuvoRetro: the engine runs without host functions. Replace the few libc system calls
 * that bsnes pulls in. Time is fixed so power-on randomization is the same every run. */
#include <stdint.h>
#include <stdlib.h>
#include <wasi/api.h>

__wasi_errno_t __wasi_clock_time_get(__wasi_clockid_t id, __wasi_timestamp_t precision, __wasi_timestamp_t* time) {
  (void)id; (void)precision;
  *time = 0;
  return 0;
}
__wasi_errno_t __wasi_fd_write(__wasi_fd_t fd, const __wasi_ciovec_t* iovs, size_t count, __wasi_size_t* written) {
  (void)fd;
  size_t total = 0;
  for(size_t i = 0; i < count; i++) total += iovs[i].buf_len;
  *written = (__wasi_size_t)total;
  return 0;
}
__wasi_errno_t __wasi_fd_close(__wasi_fd_t fd) { (void)fd; return __WASI_ERRNO_BADF; }
__wasi_errno_t __wasi_environ_sizes_get(__wasi_size_t* count, __wasi_size_t* size) { *count = 0; *size = 0; return 0; }
__wasi_errno_t __wasi_environ_get(uint8_t** environ, uint8_t* buffer) { (void)environ; (void)buffer; return 0; }
void __cxa_rethrow(void) { abort(); }
#include <unistd.h>
#if defined(VUVO_DIAG)
/* Diagnostics: current heap end (bytes). */
__attribute__((export_name("vr_heap"))) uint32_t vr_heap(void) { return (uint32_t)(uintptr_t)sbrk(0); }
#endif
