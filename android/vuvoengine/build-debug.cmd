@echo off
rem VuvoRetro Engine debug build (arm64). Run from anywhere; everything stays on E:.
setlocal
set JAVA_HOME=E:\Android\jdk-21
set ANDROID_HOME=E:\Android\Sdk
set ANDROID_SDK_ROOT=E:\Android\Sdk
set GRADLE_USER_HOME=E:\Android\user-home\gradle
set ANDROID_USER_HOME=E:\Android\user-home
set TEMP=E:\Build\VuvoRetroPSP\tmp
set TMP=E:\Build\VuvoRetroPSP\tmp
rem CMake (glslang) needs Python 3; the one bundled with emsdk is used (PATH is too long to extend in cmd).
set VUVO_PYTHON=E:/DevTools/emsdk/python/3.13.3_64bit/python.exe
cd /d "%~dp0..\.."
call "%~dp0..\..\gradlew.bat" --no-daemon -PANDROID_VERSION_CODE=1 -PANDROID_VERSION_NAME=0.1.0 :android:assembleVuvoengineDebug
