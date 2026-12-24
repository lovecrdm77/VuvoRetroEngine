// VuvoRetro Engine: winbase.cpp must not change the folder of the whole app.
// Copyright (C) 2026 GNSOFTECH. GPL-3.0-or-later.
#pragma once
#include <unistd.h>
inline int stay(const char*) { return 0; }
#define chdir stay
