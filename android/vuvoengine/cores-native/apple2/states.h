// VuvoRetro Engine: YamlHelper.cpp and SaveState.cpp (YamlHelper.h closes the file there) write and read states in memory (files.cpp) instead of files.
// Copyright (C) 2026 GNSOFTECH. GPL-3.0-or-later.
#pragma once
#include <cstdio>
FILE* stateOpen(const char* name, const char* mode);
int stateClose(FILE* f);
#define fopen stateOpen
#define fclose stateClose
