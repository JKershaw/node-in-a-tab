// What Brotli needs of the C library, and nothing else: memory in blocks of powers of two, and copying.
#include <stddef.h>
#include <stdint.h>
extern unsigned char __heap_base; static uintptr_t top; typedef struct F { struct F* next; } F; static F* lists[32];
__attribute__((export_name("malloc"))) void* malloc(size_t n) {
  int o = 4; while (((size_t)1 << o) < n + 8) o++; if (lists[o]) { F* f = lists[o]; lists[o] = f->next; return f; }
  if (!top) top = ((uintptr_t)&__heap_base + 15) & ~(uintptr_t)15; uintptr_t p = top, end = p + 16 + ((size_t)1 << o), have = __builtin_wasm_memory_size(0) << 16;
  if (end > have && __builtin_wasm_memory_grow(0, (end - have + 65535) >> 16) == (size_t)-1) return 0; top = end; *(uint32_t*)(p + 8) = o; return (void*)(p + 16);
}
__attribute__((export_name("free"))) void free(void* q) { if (!q) return; uint32_t o = *(uint32_t*)((uintptr_t)q - 8); F* f = q; f->next = lists[o]; lists[o] = f; }
void* memcpy(void* d, const void* s, size_t n) { __builtin_memcpy(d, s, n); return d; }
void* memmove(void* d, const void* s, size_t n) { __builtin_memmove(d, s, n); return d; }
void* memset(void* d, int c, size_t n) { __builtin_memset(d, c, n); return d; }
int memcmp(const void* a, const void* b, size_t n) { const unsigned char *x = a, *y = b; for (; n; n--, x++, y++) if (*x != *y) return *x - *y; return 0; }
size_t strlen(const char* s) { size_t n = 0; while (s[n]) n++; return n; }
void exit(int c) { __builtin_trap(); } void abort(void) { __builtin_trap(); }
