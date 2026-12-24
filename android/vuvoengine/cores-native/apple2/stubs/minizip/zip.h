// VuvoRetro Engine: the app opens ZIP files before a disk reaches this core, so AppleWin's own
// ZIP support is answered with "cannot". Copyright (C) 2026 GNSOFTECH. GPL-3.0-or-later.
#pragma once
#include <ctime>
#include "zlib.h"
using zipFile = void*;
struct tm_zip { int tm_sec, tm_min, tm_hour, tm_mday, tm_mon, tm_year; };
struct zip_fileinfo { tm_zip tmz_date; unsigned long dosDate, internal_fa, external_fa; };
#define APPEND_STATUS_CREATE 0
#define ZIP_OK 0
#define ZIP_BADZIPFILE (-103)
inline zipFile zipOpen(const char*, int) { return nullptr; }
inline int zipOpenNewFileInZip(zipFile, const char*, const zip_fileinfo*, const void*, unsigned, const void*, unsigned, const char*, int, int) { return -1; }
inline int zipWriteInFileInZip(zipFile, const void*, unsigned) { return -1; }
inline int zipCloseFileInZip(zipFile) { return -1; }
inline int zipClose(zipFile, const char*) { return -1; }
