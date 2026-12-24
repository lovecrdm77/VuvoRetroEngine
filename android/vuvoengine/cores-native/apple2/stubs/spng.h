// VuvoRetro Engine: the app takes its own pictures, so AppleWin writes no PNG files.
// Copyright (C) 2026 GNSOFTECH. GPL-3.0-or-later.
#pragma once
#include <cstdint>
#include <cstdio>
#include <cstddef>
#include "zlib.h"
struct spng_ctx;
struct spng_ihdr { uint32_t width, height; uint8_t bit_depth, color_type, compression_method, filter_method, interlace_method; };
enum { SPNG_CTX_ENCODER, SPNG_COLOR_TYPE_TRUECOLOR, SPNG_IMG_COMPRESSION_LEVEL, SPNG_IMG_WINDOW_BITS, SPNG_FMT_PNG, SPNG_ENCODE_FINALIZE };
inline spng_ctx* spng_ctx_new(int) { return nullptr; }
inline void spng_ctx_free(spng_ctx*) {}
inline int spng_set_png_file(spng_ctx*, FILE*) { return 1; }
inline int spng_set_ihdr(spng_ctx*, spng_ihdr*) { return 1; }
inline int spng_set_option(spng_ctx*, int, int) { return 1; }
inline int spng_encode_image(spng_ctx*, const void*, size_t, int, int) { return 1; }
inline const char* spng_strerror(int) { return "no pictures"; }
