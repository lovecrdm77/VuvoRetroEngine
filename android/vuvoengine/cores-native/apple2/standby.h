// VuvoRetro Engine. Copyright (C) 2026 GNSOFTECH. GPL-3.0-or-later.
#pragma once
#include "SSI263Synth.h"
#include <algorithm>
#include <cstring>
#include <type_traits>

// An unused Mockingboard speech chip still clocks its dividers. Only from
// reset with CTL high throughout: both drives are zero, so the initially
// uncharged tract produces zero at every sample. Never assume that after
// speech, even when the output has gone quiet again.
class StandbySynth : public SSI263Synth {
	static_assert(std::is_trivially_copyable_v<SSI263Synth>);
	// Allow the setup latches to settle, then check two pitch periods.
	// Only fold clocks if the entire state repeats, including the filter,
	// source, glide and scan phases. A different divider can fail this test.
	static constexpr uint32_t SETTLE = 512, PERIOD = 32768;
	// Keep the snapshot out of the base class tail padding.
	alignas(SSI263Synth) unsigned char initial[sizeof(SSI263Synth)] = {};
	enum Mode { Checking, Repeating, Active } mode = Checking;
	uint32_t ticks = 0;

	void resume() {
		if (mode == Repeating) SSI263Synth::Advance(ticks);
		mode = Active;
	}
public:
	void Reset(uint32_t hz) {
		SSI263Synth::Reset(hz);
		mode = Checking;
		ticks = 0;
	}
	void Write(uint8_t reg, uint8_t value) {
		if (mode != Checking || ticks || ((reg & 7) == 3 && !(value & 0x80))) resume();
		SSI263Synth::Write(reg, value);
	}
	void SetFunction(uint8_t function) {
		if (mode != Checking || ticks) resume();
		SSI263Synth::SetFunction(function);
	}
	void SetClock(uint32_t hz) {
		if (mode != Checking || ticks) resume();
		SSI263Synth::SetClock(hz);
	}
	void Advance(uint32_t count) {
		while (mode == Checking && count) {
			const uint32_t boundary = ticks < SETTLE ? SETTLE : SETTLE + PERIOD;
			const uint32_t step = std::min(count, boundary - ticks);
			SSI263Synth::Advance(step);
			ticks += step;
			count -= step;
			const auto* state = static_cast<const SSI263Synth*>(this);
			if (ticks == SETTLE) std::memcpy(initial, state, sizeof(initial));
			if (ticks == SETTLE + PERIOD) {
				mode = std::memcmp(initial, state, sizeof(initial)) == 0 ? Repeating : Active;
				ticks = 0;
			}
		}
		if (mode == Repeating) ticks = (ticks + count) % PERIOD;
		else if (count) SSI263Synth::Advance(count);
	}
};
