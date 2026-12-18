#!/bin/bash
# Link the objects, then apply Asyncify so co_switch (import vr.co_switch) can unwind and rewind.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd); root=$(dirname "$here")
. "$here/env.sh"
cd "$root"
$EMXX obj/*.o -O3 -o out/bsnes-raw.wasm --no-entry -sSTANDALONE_WASM -sINITIAL_MEMORY=128MB -sALLOW_MEMORY_GROWTH=0 \
  -sSTACK_SIZE=1MB -sFILESYSTEM=0 -sERROR_ON_UNDEFINED_SYMBOLS=0 2>&1 | grep -v vr_co_switch || true
/e/DevTools/emsdk/upstream/bin/wasm-opt.exe out/bsnes-raw.wasm -o out/bsnes.wasm --enable-bulk-memory --enable-nontrapping-float-to-int \
  --enable-sign-ext --enable-mutable-globals --asyncify --pass-arg=asyncify-imports@vr.co_switch -O3
ls -la out
