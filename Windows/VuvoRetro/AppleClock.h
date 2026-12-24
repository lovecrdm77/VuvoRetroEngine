// VuvoRetro Apple II. The frontend calls this once per displayed frame.
// Read samples are collected in Disk2InterfaceCard::IORead, never on writes.
#pragma once
#include "Core.h"
#include "CardManager.h"
#include "Disk.h"
#include "Speaker.h"
#include "MockingboardCardManager.h"
#include <chrono>
extern unsigned vuvoDiskReads;
namespace vuvo {
template<class Step> inline bool tickDisk(Disk2InterfaceCard* disk, bool allowFast, unsigned speed,
                     Step advance) {
    const bool spinning = disk && disk->IsConditionForFullSpeed();
    // Keep bit cells and CPU timing together for disks (especially WOZ).
    const unsigned clock = spinning ? 10 : speed;
    if (g_dwSpeed != clock) {
        g_dwSpeed = clock;
        SetCurrentCLK6502();
    }
    unsigned reads = vuvoDiskReads;
    vuvoDiskReads = 0;
    if (!allowFast || !spinning || clock != 10 || reads < 4) return false;
    const auto end = std::chrono::steady_clock::now() + std::chrono::milliseconds(7);
    unsigned extra=0;
    while (reads >= 4 && extra < 11 && disk->IsConditionForFullSpeed() &&
           !Spkr_IsActive() && !GetCardMgr().GetMockingboardCardMgr().IsActiveToPreventFullSpeed() &&
           std::chrono::steady_clock::now() < end) {
        g_bFullSpeed = true;
        advance();
        g_bFullSpeed = false;
        reads = vuvoDiskReads;
        vuvoDiskReads = 0;
        ++extra;
    }
    return extra != 0;
}
}