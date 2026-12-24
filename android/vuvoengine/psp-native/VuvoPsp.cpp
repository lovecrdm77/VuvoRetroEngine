// VuvoRetro Engine - the PSP game under VuvoRetro's own play screen. See VuvoPsp.h.
// Copyright (C) 2026 GNSOFTECH. GNU General Public License 2.0 or later, like PPSSPP itself.

#include "VuvoPsp.h"

#include <algorithm>
#include <atomic>
#include <chrono>
#include <condition_variable>
#include <map>
#include <mutex>

#include <jni.h>

#include "Common/Log.h"
#include "Common/StringUtils.h"
#include "Common/System/System.h"
#include "Core/Config.h"
#include "Core/Core.h"
#include "Core/ELF/ParamSFO.h"
#include "Core/HLE/sceCtrl.h"
#include "Core/HW/Display.h"
#include "Core/SaveState.h"
#include "Core/System.h"

namespace VuvoPsp {

// The play page's "continue" save: a slot of its own, outside the five PPSSPP offers.
constexpr int AUTO_SLOT = 9;

enum class Phase { Boot, Ready, Error };

static std::atomic<bool> g_active{false};
static std::atomic<bool> g_menuAsked{false};
static std::atomic<bool> g_paused{false};
// The continue save is being kept as it is (the player started over or loaded another slot).
static std::atomic<bool> g_keepAuto{false};
static std::atomic<bool> g_fast{false};  // twice the speed

// Everything below is guarded by g_mutex.
static std::mutex g_mutex;
static std::condition_variable g_changed;
static Phase g_phase = Phase::Boot;
static int g_boots = 0;
static std::string g_prefix;
static std::string g_error;
static bool g_restoreFailed = false;
static bool g_resumeOnBoot = true;
// Answers to the page's requests: "" while it waits.
static std::map<int, std::string> g_answers;
static int g_asked = 0;
static u32 g_held = 0;

bool Active() {
	return g_active;
}

static void Answer(int id, bool ok, std::string_view message) {
	std::lock_guard<std::mutex> guard(g_mutex);
	g_answers[id] = ok ? "ok" : "no:" + std::string(message);
	g_changed.notify_all();
}

static void SetPhase(Phase phase) {
	std::lock_guard<std::mutex> guard(g_mutex);
	g_phase = phase;
	g_changed.notify_all();
}

static bool Running() {
	return PSP_IsInited() && PSP_GetBootState() == BootState::Complete;
}

// What the play page needs from PPSSPP's settings. Again after each boot: a game may have settings of its own.
static void ApplySettings() {
	g_Config.bShowTouchControls = false;
	g_Config.iAutoLoadSaveState = 0;
	g_Config.bEnableSound = true;
	g_Config.bEnableStateUndo = false;
	g_Config.bTiltInputEnabled = false;
	g_Config.bShowTouchPause = false;
	g_Config.bTouchGliding = false;
	g_Config.iScreenRotation = ROTATION_AUTO;
	g_Config.iShowStatusFlags = 0;
}

static void Pause(bool pause);

// Fast forward by PPSSPP's own alternative speed, which also skips the pictures the screen cannot show.
static void ApplySpeed() {
	g_Config.iAltSpeedPercent1 = 200;
	PSP_CoreParameter().fpsLimit = g_fast ? FPSLimit::CUSTOM1 : FPSLimit::NORMAL;
}

// The game waits, stopped, until the page shows it and asks to go on.
void OnBooted(bool reset) {
	ApplySettings();
	ApplySpeed();
	g_paused = false;
	const std::string prefix = SaveState::GetGamePrefix(g_paramSFO);
	bool resume;
	{
		std::lock_guard<std::mutex> guard(g_mutex);
		g_prefix = prefix;
		g_error.clear();
		g_restoreFailed = false;
		g_boots++;
		g_held = 0;
		resume = g_resumeOnBoot && !reset;
	}
	if (resume && SaveState::HasSaveInSlot(prefix, AUTO_SLOT)) {
		SaveState::LoadSlot(prefix, AUTO_SLOT, [](SaveState::Status status, std::string_view message, std::string_view) {
			std::lock_guard<std::mutex> guard(g_mutex);
			g_restoreFailed = status == SaveState::Status::FAILURE;
			// A failed load may leave the game half restored: never save over the good one by itself.
			if (g_restoreFailed)
				g_keepAuto = true;
			Pause(true);
			g_phase = Phase::Ready;
			g_changed.notify_all();
		});
		return;
	}
	Pause(true);
	SetPhase(Phase::Ready);
}

void OnBootError(std::string_view message) {
	std::lock_guard<std::mutex> guard(g_mutex);
	g_error = message.empty() ? "error" : std::string(message);
	g_phase = Phase::Error;
	g_changed.notify_all();
}

void AskMenu() {
	g_menuAsked = true;
}

static void Pause(bool pause) {
	if (!Running())
		return;
	g_paused = pause;
	if (pause) {
		__CtrlUpdateButtons(0, CTRL_MASK_USER);
		__CtrlSetAnalogXY(CTRL_STICK_LEFT, 0.0f, 0.0f);
		if (coreState != CORE_STEPPING_CPU)
			Core_Break(BreakReason::UIPause);
	} else if (coreState == CORE_STEPPING_CPU) {
		Core_Resume();
	}
}

static void ForEachLayout(void (*change)(DisplayLayoutConfig &, float, float, float), float a, float b, float c) {
	change(g_Config.GetDisplayLayoutConfig(DeviceOrientation::Landscape), a, b, c);
	change(g_Config.GetDisplayLayoutConfig(DeviceOrientation::Portrait), a, b, c);
}

static void SetEffect(const std::string &effect) {
	g_Config.vPostShaderNames.clear();
	if (effect == "crt")
		g_Config.vPostShaderNames.push_back("CRT");
	ForEachLayout([](DisplayLayoutConfig &config, float filter, float, float) {
		config.iDisplayFilter = (int)filter;
	}, effect == "pixel" ? SCALE_NEAREST : SCALE_LINEAR, 0, 0);
	System_PostUIMessage(UIMessage::GPU_CONFIG_CHANGED);
	System_PostUIMessage(UIMessage::GPU_RENDER_RESIZED);
	System_PostUIMessage(UIMessage::POSTSHADER_UPDATED);
}

static std::string GetEffect() {
	if (!g_Config.vPostShaderNames.empty())
		return "crt";
	return g_Config.GetDisplayLayoutConfig(DeviceOrientation::Landscape).iDisplayFilter == SCALE_NEAREST ? "pixel" : "smooth";
}

// One request of the page, on the main thread.
static void Run(int id, const std::string &what, const std::string &value) {
	if (what == "pause" || what == "resume") {
		Pause(what == "pause");
		return Answer(id, true, "");
	}
	if (what == "save" || what == "load") {
		if (!Running())
			return Answer(id, false, "not running");
		const int slot = atoi(value.c_str());
		const std::string prefix = SaveState::GetGamePrefix(g_paramSFO);
		auto done = [id](SaveState::Status status, std::string_view message, std::string_view) {
			Answer(id, status != SaveState::Status::FAILURE, message);
		};
		if (what == "save")
			SaveState::SaveSlot(prefix, slot, done);
		else
			SaveState::LoadSlot(prefix, slot, done);
		return;
	}
	if (what == "reset") {
		if (!Running())
			return Answer(id, false, "not running");
		if (coreState == CORE_STEPPING_CPU)
			Core_Resume();
		g_paused = false;
		SetPhase(Phase::Boot);
		System_PostUIMessage(UIMessage::REQUEST_GAME_RESET);
		return Answer(id, true, "");
	}
	if (what == "mute") {
		g_Config.bEnableSound = value != "1";
	} else if (what == "speed") {
		g_fast = value == "2";
		ApplySpeed();
	} else if (what == "effect") {
		SetEffect(value);
	} else if (what == "quality") {
		g_Config.iInternalResolution = std::clamp(atoi(value.c_str()), 1, 4);
		System_PostUIMessage(UIMessage::GPU_RENDER_RESIZED);
	} else if (what == "skip") {
		// Skips drawing only while the phone is too slow for the game.
		g_Config.bAutoFrameSkip = value == "1";
		g_Config.iFrameSkip = g_Config.bAutoFrameSkip ? 2 : 0;
		g_Config.UpdateAfterSettingAutoFrameSkip();
	} else {
		return Answer(id, false, "unknown");
	}
	Answer(id, true, "");
}

static int Ask(const std::string &what, const std::string &value) {
	int id;
	{
		std::lock_guard<std::mutex> guard(g_mutex);
		id = ++g_asked;
		g_answers[id] = "";
		// Answers nobody came back for.
		while (g_answers.size() > 64)
			g_answers.erase(g_answers.begin());
	}
	System_RunOnMainThread([id, what, value] { Run(id, what, value); });
	return id;
}

static std::string JsonText(const std::string &text) {
	std::string out = "\"";
	for (unsigned char c : text) {
		if (c == '"' || c == '\\') {
			out += '\\';
			out += (char)c;
		} else if (c < 0x20) {
			out += ' ';
		} else {
			out += (char)c;
		}
	}
	return out + "\"";
}

}  // namespace VuvoPsp

using namespace VuvoPsp;

static std::string Text(JNIEnv *env, jstring value) {
	if (!value)
		return "";
	const char *chars = env->GetStringUTFChars(value, nullptr);
	std::string out = chars ? chars : "";
	if (chars)
		env->ReleaseStringUTFChars(value, chars);
	return out;
}

#define PSP_CORE(name) Java_com_gnsoftech_vuvoretro_engine_PspCore_##name

// A play screen is about to open a game.
extern "C" JNIEXPORT void JNICALL PSP_CORE(begin)(JNIEnv *, jclass) {
	g_active = true;
	g_menuAsked = false;
	g_paused = false;
	g_keepAuto = false;
	g_fast = false;
	std::lock_guard<std::mutex> guard(g_mutex);
	g_phase = Phase::Boot;
	g_error.clear();
	g_prefix.clear();
	g_restoreFailed = false;
	g_resumeOnBoot = true;
	g_answers.clear();
	g_held = 0;
}

// After PPSSPP has read its settings, before the first frame.
extern "C" JNIEXPORT void JNICALL PSP_CORE(settings)(JNIEnv *, jclass) {
	ApplySettings();
}

extern "C" JNIEXPORT void JNICALL PSP_CORE(end)(JNIEnv *, jclass) {
	g_active = false;
}

extern "C" JNIEXPORT jstring JNICALL PSP_CORE(state)(JNIEnv *env, jclass) {
	std::string out;
	const CoreState core = coreState;
	{
		std::lock_guard<std::mutex> guard(g_mutex);
		const char *phase = g_phase == Phase::Boot ? "boot" : g_phase == Phase::Error ? "error" :
			core == CORE_RUNTIME_ERROR ? "stopped" : "ready";
		out = StringFromFormat("{\"phase\":\"%s\",\"boots\":%d,\"paused\":%s,\"restoreFailed\":%s,\"menu\":%s,",
			phase, g_boots, g_paused ? "true" : "false", g_restoreFailed ? "true" : "false",
			g_menuAsked.exchange(false) ? "true" : "false");
		out += "\"error\":" + JsonText(g_error) + ",\"prefix\":" + JsonText(g_prefix) + ",";
	}
	float vps = 0.0f;
	if (Running())
		__DisplayGetVPS(&vps);
	out += StringFromFormat("\"effect\":\"%s\",\"quality\":%d,\"skip\":%s,\"vps\":%d}", GetEffect().c_str(),
		g_Config.iInternalResolution, g_Config.bAutoFrameSkip ? "true" : "false", (int)vps);
	return env->NewStringUTF(out.c_str());
}

extern "C" JNIEXPORT jint JNICALL PSP_CORE(ask)(JNIEnv *env, jclass, jstring what, jstring value) {
	return Ask(Text(env, what), Text(env, value));
}

// "" while it waits, then "ok" or "no:<why>" once.
extern "C" JNIEXPORT jstring JNICALL PSP_CORE(answer)(JNIEnv *env, jclass, jint id) {
	std::string out;
	{
		std::lock_guard<std::mutex> guard(g_mutex);
		auto it = g_answers.find(id);
		if (it == g_answers.end()) {
			out = "no:";
		} else {
			out = it->second;
			if (!out.empty())
				g_answers.erase(it);
		}
	}
	return env->NewStringUTF(out.c_str());
}

extern "C" JNIEXPORT void JNICALL PSP_CORE(keepAuto)(JNIEnv *, jclass, jboolean keep) {
	g_keepAuto = keep;
}

// The page's buttons (its own bits, see engines.js: the diamond by place) and the stick, -1 to 1, y up.
extern "C" JNIEXPORT void JNICALL PSP_CORE(input)(JNIEnv *, jclass, jint mask, jfloat x, jfloat y) {
	if (!g_active || g_paused || !Running())
		return;
	static const u32 bits[12] = {
		CTRL_CIRCLE, CTRL_CROSS, CTRL_SELECT, CTRL_START, CTRL_RIGHT, CTRL_LEFT,
		CTRL_UP, CTRL_DOWN, CTRL_RTRIGGER, CTRL_LTRIGGER, CTRL_TRIANGLE, CTRL_SQUARE,
	};
	u32 now = 0;
	for (int i = 0; i < 12; i++) {
		if (mask & (1 << i))
			now |= bits[i];
	}
	u32 before;
	{
		std::lock_guard<std::mutex> guard(g_mutex);
		before = g_held;
		g_held = now;
	}
	// Only what the screen held is let go: a gamepad's buttons are its own.
	__CtrlUpdateButtons(now & ~before, before & ~now);
	__CtrlSetAnalogXY(CTRL_STICK_LEFT, std::clamp(x, -1.0f, 1.0f), std::clamp(y, -1.0f, 1.0f));
}

// Where the page shows the game: the picture's centre and scale, relative to the whole screen.
extern "C" JNIEXPORT void JNICALL PSP_CORE(place)(JNIEnv *, jclass, jfloat x, jfloat y, jfloat scale) {
	const float px = std::clamp(x, 0.0f, 1.0f), py = std::clamp(y, 0.0f, 1.0f), s = std::clamp(scale, 0.1f, 1.0f);
	System_RunOnMainThread([px, py, s] {
		ForEachLayout([](DisplayLayoutConfig &config, float cx, float cy, float size) {
			config.fDisplayOffsetX = cx;
			config.fDisplayOffsetY = cy;
			config.fDisplayScale = size;
			config.bIgnoreScreenInsets = true;
			config.bDisplayStretch = false;
			config.bDisplayIntegerScale = false;
			config.sOverlay.clear();
		}, px, py, s);
		System_PostUIMessage(UIMessage::GPU_RENDER_RESIZED);
	});
}

// The screen is going away: stop the game and write the continue save while the render thread still runs.
extern "C" JNIEXPORT jboolean JNICALL PSP_CORE(leaving)(JNIEnv *, jclass, jint waitMs) {
	{
		std::lock_guard<std::mutex> guard(g_mutex);
		if (!g_active || g_phase != Phase::Ready)
			return false;
	}
	const CoreState core = coreState;
	if (core == CORE_RUNTIME_ERROR || core == CORE_POWERDOWN)
		return false;
	// Already stopped, its continue save was written when it stopped.
	if (g_paused && !SaveState::IsBusy())
		return true;
	Ask("pause", "");
	const int id = g_keepAuto ? Ask("pause", "") : Ask("save", std::to_string(AUTO_SLOT));
	std::unique_lock<std::mutex> lock(g_mutex);
	return g_changed.wait_for(lock, std::chrono::milliseconds(waitMs), [id] {
		auto it = g_answers.find(id);
		return it == g_answers.end() || !it->second.empty();
	});
}
