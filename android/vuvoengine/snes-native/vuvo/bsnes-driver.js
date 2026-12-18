// VuvoRetro bsnes driver: instantiates the Asyncify build and runs its cooperative threads.
// The engine's only import is vr.co_switch(from, to). When bsnes switches threads, the
// current thread is unwound back here and the target thread is started or rewound.
// Thread header (libco-vuvo.c): +0 save position, +4 save end, +8 started, +12 sp, +16 stack top.
function bsnesInstance(moduleCode) {
  const imports = WebAssembly.Module.imports(moduleCode);
  if (imports.length !== 1 || imports[0].module !== 'vr' || imports[0].name !== 'co_switch' ||
      imports[0].kind !== 'function') throw new Error('외부 기능을 요청하는 엔진입니다.');
  let E, u32, rewinding = false, from = 0, to = 0;
  const co_switch = (a, b) => {
    if (rewinding) {
      E.asyncify_stop_rewind();
      rewinding = false;
      return;
    }
    from = a >>> 0;
    to = b >>> 0;
    E.asyncify_start_unwind(from);
  };
  const instance = new WebAssembly.Instance(moduleCode, {vr: {co_switch}});
  E = instance.exports;
  E._initialize();
  const main = E.vr_main_fiber() >>> 0;
  const word = (ptr, index) => new Uint32Array(E.memory.buffer, ptr, 5)[index];
  const setWord = (ptr, index, value) => { new Uint32Array(E.memory.buffer, ptr, 5)[index] = value; };
  // Run one export to completion, servicing every thread switch it causes.
  const run = (name, args) => {
    let result = E[name](...args);
    let guard = 0;
    while (E.asyncify_get_state() === 1) {
      if (++guard > 50000000) throw new Error('엔진 스레드 전환이 끝나지 않습니다.');
      E.asyncify_stop_unwind();
      setWord(from, 3, E.vr_get_sp());
      const target = to;
      if (target === main) {
        E.vr_set_sp(word(main, 3));
        rewinding = true;
        E.asyncify_start_rewind(main);
        result = E[name](...args);
      } else {
        if (word(target, 2)) {
          E.vr_set_sp(word(target, 3));
          rewinding = true;
          E.asyncify_start_rewind(target);
        } else {
          setWord(target, 2, 1);
          E.vr_set_sp(word(target, 4));
        }
        E.vr_fiber_entry(target);
        if (E.asyncify_get_state() !== 1) throw new Error('엔진 스레드가 예기치 않게 끝났습니다.');
      }
    }
    return result;
  };
  const wrapped = {memory: E.memory};
  for (const name of ['rom_ptr','fps','overscan','frame_number','video_ptr','audio_ptr',
    'state_ptr','state_size','sram_ptr','sram_size']) wrapped[name] = (...a) => E[name](...a);
  for (const name of ['boot','tick','save','load','load_battery']) wrapped[name] = (...a) => run(name, a);
  return wrapped;
}
