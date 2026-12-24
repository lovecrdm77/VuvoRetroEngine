/* VuvoRetro Engine: the command unit of the V9938 and V9958, as VDP.c of blueMSX calls it.
 * Copyright (C) 2026 GNSOFTECH. GPL-3.0-or-later. Written anew; see vdpcmd.c. */
#ifndef VUVO_V9938_H
#define VUVO_V9938_H

#include "MsxTypes.h"

typedef struct VdpCmdState VdpCmdState;

VdpCmdState* vdpCmdCreate(int vramSize, UInt8* vram, UInt32 time);  /* time: 21477270 ticks a second */
void vdpCmdDestroy(VdpCmdState* c);
void vdpCmdWrite(VdpCmdState* c, UInt8 reg, UInt8 value, UInt32 time);  /* reg 0-14 = R#32-R#46 */
UInt8 vdpCmdPeek(VdpCmdState* c, UInt8 reg, UInt32 time);
void vdpSetScreenMode(VdpCmdState* c, int screen, int anyScreen);  /* anyScreen: R#25 CMD of the V9958 */
void vdpSetTimingMode(VdpCmdState* c, UInt8 mode);  /* bit 0: a line is being shown, bit 1: no sprites */
UInt8 vdpGetStatus(VdpCmdState* c);  /* TR, BD and CE of S#2 */
UInt16 vdpGetBorderX(VdpCmdState* c);
UInt8 vdpGetColor(VdpCmdState* c);
void vdpCmdExecute(VdpCmdState* c, UInt32 time);
void vdpCmdFlush(VdpCmdState* c);
void vdpCmdFlushAll(void);
void vdpCmdLoadState(VdpCmdState* c);
void vdpCmdSaveState(VdpCmdState* c);

#endif
