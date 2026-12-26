#pragma once
#include <stddef.h>
#define EXIT_FAILURE 1
void* malloc(size_t); void free(void*); void exit(int) __attribute__((noreturn)); void abort(void) __attribute__((noreturn));
