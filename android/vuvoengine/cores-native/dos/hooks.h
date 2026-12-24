// Seen by DOSBox Pure's src/dos/drive_union.cpp only (see build.sh). What a game writes is kept in
// memory and goes into its save here, not into a file of the phone.
#pragma once
#include <unistd.h>
#include "dosbox.h"
#include "pic.h"
extern "C" int vuvo_truncate(long size);
// Remembers the writing that DOSBox put off, so that it can be done at once when the player saves.
void vuvo_later(PIC_EventHandler handler, float delay, Bitu value);
void vuvo_not_later(PIC_EventHandler handler, Bitu value);
#define ftruncate(file, size) vuvo_truncate((long)(size))
#define PIC_AddEvent(handler, delay, value) vuvo_later(handler, delay, value)
#define PIC_RemoveSpecificEvents(handler, value) vuvo_not_later(handler, value)
