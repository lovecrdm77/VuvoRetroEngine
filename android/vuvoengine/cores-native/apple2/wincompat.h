// VuvoRetro Engine: the few plain types AppleWin's sources name, for a 64-bit phone.
// Written anew instead of the file of this name in AppleWin, which states no licence of its own.
// Copyright (C) 2026 GNSOFTECH. GPL-3.0-or-later.
#pragma once
#include <cassert>
#include <cstddef>
#include <cstdint>

using BYTE = uint8_t;
using UCHAR = uint8_t;
using WORD = uint16_t;
using USHORT = uint16_t;
using UINT16 = uint16_t;
using INT16 = int16_t;
using DWORD = uint32_t;
using ULONG = uint32_t;
using UINT = uint32_t;
using UINT32 = uint32_t;
using INT = int;
using BOOL = int;
using LONG = int;
using SHORT = short;
using HRESULT = int;
using LCID = DWORD;
using COLORREF = DWORD;
#define __int64 long long int
using LONGLONG = long long;
using UINT64 = unsigned long long;
using INT_PTR = intptr_t;
using UINT_PTR = uintptr_t;
using LONG_PTR = intptr_t;
using ULONG_PTR = uintptr_t;
using DWORD_PTR = uintptr_t;
using LRESULT = intptr_t;
using LPARAM = intptr_t;
using WPARAM = uintptr_t;
using HWND = void*;
using errno_t = int;

using CHAR = char;
using WCHAR = wchar_t;
using PCHAR = char*;
using LPSTR = char*;
using LPTSTR = char*;
using PTSTR = char*;
using LPCSTR = const char*;
using LPCTSTR = const char*;
using LPWSTR = wchar_t*;
using LPCWSTR = const wchar_t*;
using LPVOID = void*;
using LPCVOID = const void*;
using LPBOOL = BOOL*;
using LPBYTE = BYTE*;
using LPWORD = WORD*;
using LPDWORD = DWORD*;
using PLONG = LONG*;
using LPCOLORREF = COLORREF*;
#define VOID void
#define CONST const
#define FAR
#define TRUE 1
#define FALSE 0
#define MAX_PATH 260
#define WINAPI
#define CALLBACK
#define __stdcall
#define __forceinline inline
#define _ASSERT(condition)

constexpr WORD MAKEWORD(unsigned low, unsigned high) { return (WORD)((low & 0xff) | (high & 0xff) << 8); }
constexpr LONG MAKELONG(unsigned low, unsigned high) { return (LONG)((low & 0xffff) | (high & 0xffff) << 16); }
constexpr BYTE LOBYTE(uintptr_t v) { return (BYTE)v; }
constexpr BYTE HIBYTE(uintptr_t v) { return (BYTE)(v >> 8); }
constexpr WORD LOWORD(uintptr_t v) { return (WORD)v; }
constexpr WORD HIWORD(uintptr_t v) { return (WORD)(v >> 16); }
