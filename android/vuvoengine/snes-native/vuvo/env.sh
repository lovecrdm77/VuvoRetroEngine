# Emscripten environment for the VuvoRetro bsnes build. EMSDK = folder of an activated Emscripten SDK (Windows, Git Bash).
E=$(cygpath -m "${EMSDK:?Set EMSDK to the folder of the Emscripten SDK}") P=$(cygpath -u "$EMSDK")
export EMSDK=$E EM_CONFIG=$E/.emscripten EM_CACHE=${EM_CACHE:-$E/upstream/emscripten/cache}
export EMSDK_NODE=$(cygpath -m "$(ls "$P"/node/*/node.exe "$P"/node/*/bin/node.exe 2>/dev/null | tail -1)") EMSDK_PYTHON=$(cygpath -m "$(ls "$P"/python/*/python.exe | tail -1)")
export PATH="$P/upstream/emscripten:$P/upstream/bin:$PATH"
EMXX=$P/upstream/emscripten/em++.exe
EMCC=$P/upstream/emscripten/emcc.exe
