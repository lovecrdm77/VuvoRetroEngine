// VuvoRetro Engine: see zip.h beside this file. Copyright (C) 2026 GNSOFTECH. GPL-3.0-or-later.
#pragma once
#include "zlib.h"
using unzFile = void*;
struct tm_unz { int tm_sec, tm_min, tm_hour, tm_mday, tm_mon, tm_year; };
struct unz_global_info { unsigned long number_entry, size_comment; };
struct unz_file_info { unsigned long dosDate, uncompressed_size, internal_fa, external_fa; tm_unz tmu_date; };
#define UNZ_OK 0
#define UNZ_END_OF_LIST_OF_FILE (-100)
inline unzFile unzOpen(const char*) { return nullptr; }
inline int unzGetGlobalInfo(unzFile, unz_global_info*) { return -1; }
inline int unzGoToFirstFile(unzFile) { return -1; }
inline int unzGoToNextFile(unzFile) { return -1; }
inline int unzGetCurrentFileInfo(unzFile, unz_file_info*, char*, unsigned long, void*, unsigned long, char*, unsigned long) { return -1; }
inline int unzOpenCurrentFile(unzFile) { return -1; }
inline int unzReadCurrentFile(unzFile, void*, unsigned) { return -1; }
inline int unzCloseCurrentFile(unzFile) { return -1; }
inline int unzClose(unzFile) { return -1; }
