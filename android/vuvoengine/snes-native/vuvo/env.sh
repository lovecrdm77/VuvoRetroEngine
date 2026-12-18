# Emscripten environment for the VuvoRetro bsnes build (E: only).
E=E:/DevTools/emsdk
export EMSDK=$E EM_CONFIG=$E/.emscripten EM_CACHE=$E/upstream/emscripten/cache
export EMSDK_NODE=$E/node/24.19.0_64bit/bin/node.exe EMSDK_PYTHON=$E/python/3.13.3_64bit/python.exe
export TEMP='E:\Build\VuvoRetroSNES\tmp' TMP='E:\Build\VuvoRetroSNES\tmp' TMPDIR='E:\Build\VuvoRetroSNES\tmp'
export PATH="/e/DevTools/emsdk/upstream/emscripten:/e/DevTools/emsdk/upstream/bin:$PATH"
EMXX=/e/DevTools/emsdk/upstream/emscripten/em++.exe
EMCC=/e/DevTools/emsdk/upstream/emscripten/emcc.exe
