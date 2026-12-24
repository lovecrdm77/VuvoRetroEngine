@echo off
setlocal
if "%~1"=="" exit /b 2
if not exist "%~1" mkdir "%~1"
if not defined SDL3_ROOT exit /b 2
copy /Y "%SDL3_ROOT%\lib\x64\SDL3.dll" "%~1\SDL3.dll" >nul
if errorlevel 1 exit /b 2
copy /Y "%SDL3_ROOT%\LICENSE.txt" "%~1\SDL3-LICENSE.txt" >nul
if errorlevel 1 exit /b 2
cl /I"%SDL3_ROOT%\include" "%SDL3_ROOT%\lib\x64\SDL3.lib" setupapi.lib cfgmgr32.lib /nologo /O2 /std:c++20 /MT /utf-8 /EHsc /LD "%~dp0Controllers.cpp" /Fo"%~1\Controllers.obj" /Fe"%~1\VuvoPads.dll"
if errorlevel 1 exit /b 1
rc /nologo /I "%~dp0." /fo "%~1\Engine.res" "%~dp0Engine.rc"
if errorlevel 1 exit /b 1
ml64 /nologo /c /Fo"%~1\Registers.obj" "%~dp0Registers.asm"
if errorlevel 1 exit /b 1
cl /nologo "%~1\Engine.res" "%~1\Registers.obj" /O2 /std:c++17 /MT /utf-8 /EHsc /DUNICODE /D_UNICODE /I"%~dp0..\..\libretro\libretro-common\include" "%~dp0Engine.cpp" /Fo"%~1\Engine.obj" /Fe"%~1\VuvoRetroEngine.exe" /link /MANIFEST:EMBED /MANIFESTINPUT:"%~dp0Engine.manifest" /SUBSYSTEM:WINDOWS /ENTRY:wmainCRTStartup shell32.lib user32.lib gdi32.lib winmm.lib xinput9_1_0.lib
exit /b %ERRORLEVEL%
