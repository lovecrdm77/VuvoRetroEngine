// VuvoRetro Engine: the cards of AppleWin that no game here needs (two network cards and the Z80),
// as empty places. Copyright (C) 2026 GNSOFTECH. GPL-3.0-or-later.
#include "StdAfx.h"
#include "Uthernet1.h"
#include "Uthernet2.h"
#include "z80emu.h"
#include "Tfe/PCapBackend.h"

static const std::shared_ptr<NetworkBackend> none;
#define EMPTY(CARD, NAME) \
	void CARD::InitializeIO(LPBYTE) {} \
	void CARD::SaveSnapshot(YamlSaveHelper&) {} \
	bool CARD::LoadSnapshot(YamlLoadHelper&, UINT) { throw std::runtime_error("no such card"); } \
	const std::string& CARD::GetSnapshotCardName() { static const std::string name(NAME); return name; }
EMPTY(Z80Card, "Z80")
EMPTY(Uthernet1, "Uthernet")
EMPTY(Uthernet2, "Uthernet II")
const std::string& Z80Card::GetSnapshotCardNameOld() { return GetSnapshotCardName(); }
Uthernet1::Uthernet1(UINT slot) : NetworkCard(CT_Uthernet, slot) {}
void Uthernet1::Reset(const bool) {}
void Uthernet1::Update(const ULONG) {}
const std::shared_ptr<NetworkBackend>& Uthernet1::GetNetworkBackend() const { return none; }
Uthernet2::Uthernet2(UINT slot) : NetworkCard(CT_Uthernet2, slot) {}
Uthernet2::~Uthernet2() {}
Socket::Socket() {}
Socket::~Socket() {}
void Uthernet2::Reset(const bool) {}
void Uthernet2::Update(const ULONG) {}
const std::shared_ptr<NetworkBackend>& Uthernet2::GetNetworkBackend() const { return none; }
void Uthernet2::SetRegistryVirtualDNS(UINT, const bool) {}
bool Uthernet2::GetRegistryVirtualDNS(UINT) { return false; }
void PCapBackend::SetRegistryInterface(UINT, const std::string&) {}
std::string PCapBackend::GetRegistryInterface(UINT) { return ""; }
