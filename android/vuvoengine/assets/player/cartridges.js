(() => {
  'use strict';
  // I/O. One active request, no persistent handles, no writes.
  const BLOCK = 512 * 1024, MAX = 32 * 1024 * 1024;
  const refs = new WeakMap();
  const fail = (code,message) => Object.assign(new Error(message), {code});
  const changed = () => fail('CHANGED',T("검사한 파일이 바뀌었습니다. 다시 선택해 주세요."));
  const short = () => fail('SHORT_READ',T("파일의 일부만 읽었습니다. 원본과 저장 장치를 확인하세요."));
  const cancelled = () => new DOMException(T("취소되거나 새 선택으로 교체되었습니다."), 'AbortError');
  let active;

  async function request({signal,onProgress}, task) {
    if (signal?.aborted) throw cancelled();
    active?.abort();
    const owner = active = new AbortController();
    const abort = () => owner.abort();
    signal?.addEventListener('abort', abort, {once:true});
    const check = () => {
      if (active !== owner || owner.signal.aborted) throw cancelled();
    };
    // Stop waiting even when a Blob or crypto operation is still pending.
    function wait(promise) {
      return new Promise((resolve,reject) => {
        const stop = () => reject(cancelled());
        owner.signal.addEventListener('abort',stop,{once:true});
        Promise.resolve(promise).then(resolve,reject).finally(() =>
          owner.signal.removeEventListener('abort',stop));
        if (owner.signal.aborted) stop();
      });
    }
    let last = Date.now();
    async function progress(phase,loaded,total) {
      check();
      onProgress?.({phase,loaded,total});
      check();
      if (Date.now() - last >= 16) {
        await wait(new Promise(resolve => setTimeout(resolve,0)));
        last = Date.now();
        check();
      }
    }
    try {
      const result = await task({check,wait,progress});
      check();
      return result;
    } catch (e) {
      check();
      if (e instanceof RangeError) throw fail('MEMORY',T("이 게임을 읽을 기기 메모리가 부족합니다."));
      throw e;
    } finally {
      signal?.removeEventListener('abort',abort);
      if (active === owner) active = null;
    }
  }
  function stable(s) {
    if (s.file.size !== s.size || s.file.lastModified !== s.modified) throw changed();
  }
  async function chunk(s,offset,n,job) {
    job.check();
    stable(s);
    if (n < 1 || n > BLOCK || offset < 0 || n > s.size - offset) throw short();
    let blob, data;
    try {
      blob = s.file.slice(offset,offset+n);
      if (blob?.size !== n) throw short();
      data = await job.wait(blob.arrayBuffer());
    } catch (e) {
      job.check();
      if (e.code === 'SHORT_READ' || e instanceof RangeError) throw e;
      throw fail('IO',T("파일 조각을 읽을 수 없습니다. 파일 이동 또는 접근 권한을 확인하세요."));
    }
    job.check();
    stable(s);
    if (blob.size !== n || !(data instanceof ArrayBuffer) || data.byteLength !== n) throw short();
    return new Uint8Array(data);
  }

  // A provider can take time to acknowledge cancellation. Start it before
  // releasing the lock, but never wait for it or replace the original error.
  async function cancelReader(reader) {
    try { await reader.cancel(); } catch { /* already failed or closed */ }
  }

  // The proof hashes fixed blocks, independent of the provider's read sizes.
  // A yielded view is borrowed until the consumer requests the next block.
  async function* blocks(s,offset,size,whole,job) {
    job.check();
    stable(s);
    if (!whole || offset !== 0 || size !== s.size || size < 1024 * 1024 ||
        s.bundle || typeof File !== 'function' || !(s.file instanceof File) ||
        typeof s.file.stream !== 'function') {
      for (let i = 0; i < size; i += BLOCK) {
        yield await chunk(s,offset+i,Math.min(BLOCK,size-i),job);
      }
      return;
    }

    const block = new Uint8Array(BLOCK);
    let reader, complete = false, received = 0, used = 0;
    try {
      reader = s.file.stream().getReader();
      for (;;) {
        job.check();
        stable(s);
        const {done,value} = await job.wait(reader.read());
        job.check();
        stable(s);
        if (done === true) {
          if (received !== size || value !== undefined) throw short();
          complete = true;
          if (used) yield block.subarray(0,used);
          return;
        }
        if (done !== false || !(value instanceof Uint8Array) ||
            !value.byteLength || value.byteLength > size-received) throw short();
        received += value.byteLength;
        let pos = 0;
        while (pos < value.byteLength) {
          const n = Math.min(BLOCK-used,value.byteLength-pos);
          block.set(value.subarray(pos,pos+n),used);
          used += n;
          pos += n;
          if (used === BLOCK) {
            yield block;
            job.check();
            stable(s);
            used = 0;
          }
        }
      }
    } catch (e) {
      job.check();
      stable(s);
      if (e?.code === 'SHORT_READ' || e instanceof RangeError) throw e;
      throw fail('IO',T("파일을 순서대로 읽지 못했습니다. 파일 이동 또는 접근 권한을 확인하세요."));
    } finally {
      if (reader) {
        if (!complete) void cancelReader(reader);
        reader.releaseLock();
      }
    }
  }

  async function digest(bytes,job) {
    job.check();
    try {
      if (!globalThis.crypto?.subtle && globalThis.RetroMame?.sha256js) {
        return Uint8Array.from(RetroMame.sha256js(bytes).match(/../g),h=>parseInt(h,16));
      }
      const hash = await job.wait(globalThis.crypto.subtle.digest('SHA-256',bytes));
      job.check();
      if (!(hash instanceof ArrayBuffer) || hash.byteLength !== 32) throw new Error();
      return new Uint8Array(hash);
    } catch (e) {
      job.check();
      if (e instanceof RangeError) throw e;
      throw fail('HASH',T("이 환경에서 Web Crypto로 SHA-256을 계산할 수 없습니다."));
    }
  }
  // A bounded scan fingerprint. Save IDs always hash the exact game instead.
  async function extend(proof,data,job) {
    const pair = new Uint8Array(64);
    pair.set(proof);
    pair.set(await digest(data,job),32);
    return digest(pair,job);
  }
  const same = (a,b) => a.length === b.length && a.every((v,i) => v === b[i]);
  function read(item,options = {}) {
    return request(options, async job => {
      const ref = refs.get(item);
      if (!ref) {
        if (item?.kind === 'zip') throw fail('ZIP',T("ZIP 내부 파일 검사가 필요합니다."));
        throw fail('ENTRY',T("검사한 목록에서 열 수 있는 게임을 선택하세요."));
      }
      if (item.requiresConfirmation && options.confirm !== true) {
        throw fail('CONFIRM',item.warnings.join(' '));
      }
      const {s,proof} = ref;
      const {name,system,offset,size} = item;
      stable(s);
      await job.progress('read',0,size);
      const bytes = new Uint8Array(size);
      let check = new Uint8Array(32), loaded = 0;
      for await (const data of blocks(s,offset,size,true,job)) {
        bytes.set(data,loaded);
        check = await extend(check,data,job);
        loaded += data.length;
        await job.progress('read',loaded,size);
      }
      if (loaded !== size) throw short();
      if (!same(check,proof)) throw changed();
      await job.progress('hash',0,size);
      const id = Array.from(await digest(bytes,job),b => b.toString(16).padStart(2,'0')).join('');
      await job.progress('hash',size,size);
      stable(s);
      return {name,system,size,bytes,id};
    });
  }

  // Header recognition. A filename is a hint, never a path or executable input.
  const HEADER = 0x150;
  const consoleTypes = Object.freeze({nds:'nds',nes:'nes',sfc:'snes',smc:'snes',fig:'snes',swc:'snes',sms:'sms',gg:'gg',
    md:'md',gen:'md',smd:'md',pce:'pce',sgx:'pce'});
  const extension = name => /\.([a-z0-9]+)$/i.exec(name)?.[1].toLowerCase();
  // Folder picks and ZIP members are only candidates. Never use a relative
  // path, and always scan the selected File before offering a cartridge.
  // Most .md files are notes (README.md): with a size, only a cartridge's size counts as a game.
  const note = (name,size) => size !== undefined && /\.md$/i.test(name) && (size < 0x10000 || size % 512 !== 0);
  function accepts(name,size) {
    if (note(name,size)) return false;
    const ext = extension(name);
    return Object.hasOwn(consoleTypes,ext) || /^(gba|agb|gb|gbc|zip)$/.test(ext);
  }
  // A .bin can be anything. Only a loose file of a Mega Drive cartridge's size is looked into, and
  // only its "SEGA" mark makes it a game; inside a ZIP the name is not enough (arcade chips are .bin).
  const looseBin = (name,size) => extension(name) === 'bin' && size >= 0x10000 && size <= 0x1000000 && size % 512 === 0;
  async function filterFiles(files,{signal,onProgress} = {}) {
    const accepted = [];
    for (let i = 0; i < files.length; i++) {
      if (signal?.aborted) throw cancelled();
      if (i % 512 === 0) {
        onProgress?.({phase:'filter',loaded:i,total:files.length});
        if (i) await new Promise(resolve => setTimeout(resolve,0));
        if (signal?.aborted) throw cancelled();
      }
      if (accepts(files[i].name,files[i].size) || looseBin(files[i].name,files[i].size)) accepted.push(files[i]);
    }
    if (signal?.aborted) throw cancelled();
    return accepted;
  }
  function container(b,ext) {
    const prefix = String.fromCharCode(...b.subarray(0,64));
    if (/^(MZ|\x7fELF|%PDF|#!|\x00asm|dex\n|\xca\xfe\xba\xbe|\xcf\xfa\xed\xfe)/.test(prefix) ||
        /^\s*<(?:!doctype|html|script|svg|\?xml)/i.test(prefix) ||
        /^(exe|dll|com|bat|cmd|ps1|js|vbs|msi|apk|html?|scr|sh)$/.test(ext)) {
      throw fail('UNSAFE',T("실행 파일이나 문서로 보이는 위험한 형식입니다. 게임으로 열 수 없습니다."));
    }
    if (/^PK(?:\x03\x04|\x05\x06|\x07\x08)/.test(prefix)) return 'zip';
    if (ext === 'zip') throw fail('ZIP_HEADER',T("ZIP 시작 정보가 없거나 잘렸습니다."));
    if (/^(Rar!|7z\xbc\xaf|\x1f\x8b)/.test(prefix)) throw fail('ARCHIVE',T("지원하지 않는 압축 형식입니다."));
    return 'raw';
  }
  function magic(b,at,text) {
    return at + text.length <= b.length &&
      String.fromCharCode(...b.subarray(at,at+text.length)) === text;
  }
  const word = (b,p) => b[p] | (b[p+1] << 8);
  const mismatch = system => fail('EXTENSION',T("{0} 헤더와 파일 확장자가 다릅니다. 원본을 확인하세요.", [system]));

  // BEGIN NES parser (also bundled into the isolated Worker at build time).
  // NES 2.0 normally extends the bank count to 12 bits. A high nibble
  // of 15 changes units to bytes: 2^E * (2*M+1). Bound before allocating.
  function nesLength(low,high,unit) {
    if (high !== 15) return (low + 256*high)*unit;
    const exponent = low >>> 2;
    if (exponent > 25) throw fail('NES_SIZE',T("NES 2.0에 표시된 용량이 너무 큽니다."));
    return 2 ** exponent * (2*(low & 3)+1);
  }
  function nesHeader(b,size) {
    if (size < 16) throw fail('TRUNCATED',T("NES 헤더 16바이트가 필요합니다."));
    if (!magic(b,0,'NES\x1a')) throw fail('NES_HEADER',T("iNES 또는 NES 2.0 카트리지 헤더가 아닙니다."));
    const version = b[7] & 12, nes2 = version === 8;
    if ((version && !nes2) || (b[7] & 3)) {
      throw fail('NES_FORMAT',T("일반 패미컴용 iNES와 NES 2.0만 지원합니다. VS·PlayChoice 등은 지원하지 않습니다."));
    }
    if (nes2 && ([b[10],b[11]].some(v => (v&15) === 15 || (v>>>4) === 15) ||
        (b[12]&0xfc) || b[13] || b[14] || (b[15]&0xc0))) {
      throw fail('NES_FORMAT',T("NES 2.0 예약 필드가 잘못되었거나 별도 추가 ROM이 필요합니다."));
    }
    const mapper = (b[6] >>> 4) | (b[7]&0xf0) | (nes2 ? (b[8]&15)<<8 : 0);
    const prgSize = nesLength(b[4],nes2 ? b[9]&15 : 0,16384);
    const chrSize = nesLength(b[5],nes2 ? b[9]>>>4 : 0,8192);
    const trainerSize = b[6]&4 ? 512 : 0;
    if (!prgSize || prgSize + chrSize > MAX) {
      throw fail('NES_SIZE',T("NES 프로그램(PRG)이 없거나 PRG와 CHR의 합이 32 MiB를 초과합니다."));
    }
    const expected = 16 + trainerSize + prgSize + chrSize;
    if (size < expected) throw fail('TRUNCATED',T("NES의 트레이너·PRG·CHR 표시 용량보다 파일이 짧습니다."));
    if (size > expected) throw fail('NES_SIZE',T("NES의 트레이너·PRG·CHR 뒤에 알 수 없는 자료가 있습니다."));
    // First-stage boards: NROM, MMC1/3/5, UxROM, CNROM, AxROM, MMC2/4,
    // Color Dreams and GxROM. Zero CHR ROM is valid for CHR RAM boards.
    if (![0,1,2,3,4,5,7,9,10,11,66].includes(mapper) || (nes2 && b[8]>>>4)) {
      throw fail('NES_MAPPER',T("지원하지 않는 NES 매퍼입니다. 매퍼 {0}{1}", [mapper, nes2 ? T(" · 하위 번호 {0}", [b[8]>>>4]) : '']));
    }
    if (mapper === 0 && (![16384,32768].includes(prgSize) || ![0,8192].includes(chrSize))) {
      throw fail('NES_SIZE',T("NROM은 PRG 16·32 KiB와 CHR 0·8 KiB만 지원합니다."));
    }
    // binjnes uses 16/8 KiB counts. Never round a fractional bank, or
    // let the high CHR nibble be interpreted as part of the low byte.
    if (prgSize < 16384 || prgSize % 16384 || chrSize % 8192 ||
        prgSize > 255*16384 || chrSize > 255*8192 ||
        (mapper >= 2 && mapper !== 3 && prgSize < 32768) ||
        ([7,11,66].includes(mapper) && prgSize % 32768)) {
      throw fail('NES_SIZE',T("지원하는 NES 보드의 PRG·CHR 뱅크 크기에 맞지 않습니다."));
    }
    if ((b[6]&8) && mapper !== 4) {
      throw fail('NES_FORMAT',T("네 화면 미러링은 NES 매퍼 4만 지원합니다."));
    }
    // The core has 64 KiB PRG RAM and 32 KiB CHR RAM. Its header
    // reader cannot mix volatile/nonvolatile banks or CHR ROM and RAM.
    const ram = nes2 ? b[10]&15 : 0, nv = nes2 ? b[10]>>>4 : 0;
    const vram = nes2 ? b[11]&15 : 0;
    const battery = !!(b[6]&2);
    const prgRamShift = nes2 ? (nv || ram || 7) : 7+Math.log2(b[8] || 1);
    if ((ram && nv) || (nv && !battery) || (ram && battery) ||
        !Number.isInteger(prgRamShift) || prgRamShift < 7 || prgRamShift > 10 ||
        (nes2 && (b[11]>>>4)) || (vram && (chrSize || vram < 7 || vram > 9))) {
      throw fail('NES_RAM',T("이 NES 카트리지의 저장 메모리 용량 또는 조합을 지원하지 않습니다."));
    }
    const warnings = [];
    if (!nes2 && b.subarray(11,16).some(Boolean)) {
      warnings.push(T("구형 iNES 헤더의 예약 부분에 자료가 있습니다. 매퍼 번호를 확인하세요."));
    }
    return {system:'nes',format:nes2 ? 'NES 2.0' : 'iNES',mapper,trainerSize,prgSize,chrSize,
      headerOffset:0,romOffset:16+trainerSize,warnings,prgRamShift,battery,
      chrRamShift:chrSize ? 0 : vram || 7,timing:nes2 ? b[12] : b[9]&1};
  }
  // END NES parser

  // Some homebrew leaves both checksum fields blank. Require an
  // identifiable title in that case, and never silently accept it.
  function blankSnesChecksum(b,p) {
    const sum = word(b,p+30);
    return (sum === 0 || sum === 0xffff) && word(b,p+28) === sum &&
      b.subarray(p,p+21).some(v => v >= 33 && v <= 126);
  }
  // LoROM reset bank $00:8000 maps to byte 0, HiROM to byte $8000.
  // All exposed offsets are absolute file positions, including a possible
  // copier prefix. The engine and save ID receive the unmodified file.
  // The strict reader below is unchanged. Only when it refuses a file does
  // snesLenient look again, for common dumps it rejected: interleaved HiROM
  // copier images, odd or over-sized bodies, wrong size/RAM/region fields,
  // reset code inside the vector area and checksums left stale by patches.
  // Special chips, ExHiROM and bodies over 4 MiB stay unsupported.
  function snesHeader(b,size) {
    try {
      return snesStrict(b,size);
    } catch (e) {
      if (!/^SNES_(HEADER|SIZE|RESET|RAM|REGION|CHECKSUM)$/.test(e.code)) throw e;
      return snesLenient(b,size,e);
    }
  }
  function snesStrict(b,size) {
    const romOffset = size % 0x8000;
    if (romOffset !== 0 && romOffset !== 512) {
      throw fail('SNES_SIZE',T("SNES는 32 KiB 단위의 본문과 선택적인 512바이트 복사기 헤더가 필요합니다."));
    }
    const payload = size-romOffset;
    if (payload < 0x8000) throw fail('TRUNCATED',T("SNES 첫 번째 뱅크가 잘렸습니다."));
    if (payload > 0x400000) throw fail('SNES_EXTENDED',T("4 MiB를 넘는 확장 SNES 형식(ExHiROM·ExLoROM)은 지원하지 않습니다."));
    const candidates = [];
    let failure;
    for (const high of [false,true]) {
      const p = romOffset + (high ? 0xffc0 : 0x7fc0);
      if (p+64 > b.length) continue;
      const mode = b[p+21], type = b[p+22], power = b[p+23];
      const vector = word(b,p+60);
      const format = high ? 'HiROM' : 'LoROM';
      if (mode === 0x25 || mode === 0x35) {
        failure = fail('SNES_EXTENDED',T("SNES ExHiROM은 지원하지 않습니다."));
        continue;
      }
      const special = [0x22,0x23,0x32,0x33,0x3a].includes(mode);
      if (!special && (mode & 0xef) !== (high ? 0x21 : 0x20)) continue;
      if (special || type > 2) {
        failure = snesChip(mode,type);
        continue;
      }
      const resetOffset = romOffset + (high ? vector : vector-0x8000);
      if (vector < 0x8000 || vector === 0xffff || resetOffset >= size || resetOffset >= p) {
        failure = fail('SNES_RESET',T("SNES 리셋 벡터가 첫 뱅크의 프로그램 범위를 벗어납니다."));
        continue;
      }
      const ramPower = b[p+24], region = b[p+25];
      if (ramPower > 7 || (type === 0) !== (ramPower === 0)) {
        failure = fail('SNES_RAM',T("SNES 칩 종류와 RAM 용량이 맞지 않거나 128 KiB를 넘습니다."));
        continue;
      }
      if (region > 0x14) {
        failure = fail('SNES_REGION',T("지원하지 않는 SNES 지역 코드입니다."));
        continue;
      }
      const capacity = power <= 12 ? 1024 * 2 ** power : 0;
      // The size field rounds up to the next power of two. Recognize
      // common partial banks only at full cartridge chip boundaries.
      const partial = payload >= 0x80000 && payload % 0x80000 === 0 && payload > capacity/2 && payload < capacity;
      if (power < 5 || power > 12 || (payload !== capacity && !partial)) {
        failure = fail('SNES_SIZE',T("SNES 헤더의 ROM 용량과 실제 본문 길이가 맞지 않습니다."));
        continue;
      }
      const warnings = [];
      const complement = word(b,p+28), sum = word(b,p+30);
      if ((sum ^ complement) !== 0xffff) {
        if (partial || !blankSnesChecksum(b,p)) {
          failure = fail('SNES_CHECKSUM',T("SNES 체크섬과 보수 값이 맞지 않습니다."));
          continue;
        }
        warnings.push(T("SNES 체크섬이 비어 있습니다. 직접 만든 자료인지 확인하세요."));
      }
      candidates.push({system:'snes',format,romOffset,headerOffset:p,resetOffset,warnings,
        capacity,ramSize:ramPower ? 1024 * 2 ** ramPower : 0,battery:type === 2,
        pal:(region >= 2 && region <= 12) || region === 0x11,
        partialChecksum:partial ? sum : null});
    }
    if (candidates.length > 1) throw fail('SNES_HEADER',T("LoROM과 HiROM 헤더가 모두 있어 기종을 확정할 수 없습니다."));
    if (!candidates.length) throw failure || fail('SNES_HEADER',T("올바른 SNES LoROM·HiROM 헤더를 찾지 못했습니다."));
    return candidates[0];
  }
  function snesChip(mode,type) {
    const chip = ({3:'DSP',4:'DSP',5:'DSP',0x13:'Super FX',0x14:'Super FX',0x15:'Super FX',
      0x1a:'Super FX',0x34:'SA-1',0x35:'SA-1',0x43:'S-DD1',0x45:'S-DD1',0x55:'S-RTC',0xe3:'Super Game Boy',
      0xf3:'CX4',0xf5:'ST018',0xf6:'ST010'})[type];
    return fail('SNES_CHIP',T("일반 LoROM·HiROM만 지원합니다. SNES 특수 칩 또는 확장 형식입니다 ({0}모드 {1} · 종류 {2}).", [chip ? chip+' · ' : '', mode.toString(16), type.toString(16)]));
  }
  // Interleaved HiROM copier images keep the second half of every 64 KiB bank
  // first: file block i is bank half 2i+1, file block n+i is bank half 2i.
  function snesLenient(b,size,strictError) {
    const romOffset = size % 1024 === 512 ? 512 : 0;
    const payload = size-romOffset;
    if (payload % 0x2000) throw strictError;
    if (payload < 0x8000) throw fail('TRUNCATED',T("SNES 첫 번째 뱅크가 잘렸습니다."));
    if (payload > 0x400000) throw fail('SNES_EXTENDED',T("4 MiB를 넘는 확장 SNES 형식(ExHiROM·ExLoROM)은 지원하지 않습니다."));
    const found = [];
    let chip = null, extended = false;
    const printable = p => { let n = 0; for (let i = 0; i < 21; i++) if (b[p+i] >= 32 && b[p+i] <= 126) n++; return n; };
    for (const [at,kind] of [[0x7fc0,'lo'],[0xffc0,'hi'],[0x7fc0,'interleaved']]) {
      const p = romOffset+at;
      if (p+64 > b.length) continue;
      const mode = b[p+21], type = b[p+22], power = b[p+23];
      const high = kind !== 'lo';
      const checksum = (word(b,p+28) ^ word(b,p+30)) === 0xffff;
      const title = printable(p);
      const plausible = checksum || title >= 16;
      if (kind === 'interleaved' && (payload % 0x10000 || payload < 0x20000)) continue;
      if (plausible && (mode === 0x25 || mode === 0x35) && kind !== 'interleaved') extended = true;
      const special = [0x22,0x23,0x32,0x33,0x3a].includes(mode);
      if (plausible && kind !== 'interleaved' && (special || ((mode & 0xef) === (high ? 0x21 : 0x20) && type > 2 && type < 0xff))) {
        chip ??= snesChip(mode,type);
        continue;
      }
      if ((mode & 0xef) !== (high ? 0x21 : 0x20) || type > 2 || !plausible) continue;
      const vector = word(b,p+60);
      if (vector < 0x8000 || vector === 0xffff) continue;
      const resetOffset = romOffset + (kind === 'hi' ? vector : vector-0x8000);
      if (resetOffset >= size) continue;
      // Some games start in the header or vector area with a jump (JML/JMP) or CLC/SEI.
      if (vector >= 0xffc0 && ![0x5c,0x4c,0x18,0x78].includes(b[resetOffset])) continue;
      let capacity = 0x8000 << Math.max(0,Math.ceil(Math.log2(payload/0x8000)));
      const declared = power >= 5 && power <= 12 ? 1024 * 2 ** power : 0;
      // Half or less of the declared size is a cut dump, not a smaller chip.
      if (declared && payload*2 <= declared) continue;
      if (declared >= payload && declared <= 2*capacity) capacity = Math.max(capacity,declared);
      if (high) capacity = Math.max(capacity,0x10000);
      const ramPower = b[p+24], region = b[p+25];
      found.push({score:(checksum ? 4 : 0)+(declared === capacity ? 1 : 0)+(kind === 'interleaved' ? -1 : 0),checksum,
        entry:{system:'snes',format:'HiROM',romOffset,headerOffset:p,resetOffset,warnings:[],capacity,
          ramSize:type && ramPower >= 1 && ramPower <= 7 ? 1024 * 2 ** ramPower : type ? 0x2000 : 0,
          battery:type === 2,pal:(region >= 2 && region <= 12) || region === 0x11,partialChecksum:null,
          ...(kind === 'lo' ? {format:'LoROM'} : {}),...(kind === 'interleaved' ? {interleaved:true} : {}),
          checksumMismatch:!checksum}});
    }
    if (chip && !found.some(f => f.checksum)) throw chip;
    if (extended && !found.some(f => f.checksum)) throw fail('SNES_EXTENDED',T("SNES ExHiROM은 지원하지 않습니다."));
    found.sort((x,y) => y.score-x.score);
    if (!found.length) {
      if (strictError.code === 'SNES_HEADER') {
        throw fail('SNES_HEADER',T("올바른 SNES LoROM·HiROM 헤더를 찾지 못했습니다. 손상·개조된 파일이거나 위성 방송(BS-X) 등 다른 형식일 수 있습니다."));
      }
      throw strictError;
    }
    if (found.length > 1 && found[0].score === found[1].score) {
      throw fail('SNES_HEADER',T("LoROM과 HiROM 헤더가 모두 있어 기종을 확정할 수 없습니다."));
    }
    return found[0].entry;
  }

  // For non-power-of-two cartridges the smaller chip is mirrored up
  // to the declared size. Check that sum before accepting a short image.
  function mirroredSum(sums) {
    if (sums.length === 1) return sums[0];
    const n = 2 ** Math.floor(Math.log2(sums.length-1));
    const tail = sums.slice(n);
    const copies = n / 2 ** Math.ceil(Math.log2(tail.length));
    return (mirroredSum(sums.slice(0,n)) + copies*mirroredSum(tail)) & 0xffff;
  }

  // Master System and Game Gear. "TMR SEGA" stands in the last 16 bytes of the first 8/16/32 KiB, with a code for
  // the machine and the size. Only the start program of some consoles read it, so real cartridges carry a wrong
  // size there, many have no mark at all, and homebrew tools write one code for both machines. The extension
  // therefore names the machine and the file itself the size; the mark is kept as what the file says of itself.
  const segaSlots = [0x7ff0,0x3ff0,0x1ff0];
  function segaHeader(b,size,ext) {
    const bad = () => fail('SEGA_HEADER',T("TMR SEGA 헤더의 위치가 잘못되었거나 파일이 잘렸습니다."));
    if (size < 8192 || size % 8192) throw bad();
    if (size > 1024*1024) throw fail('SEGA_SIZE',T("지원하는 게임 용량을 넘었습니다."));
    const headerOffset = segaSlots.find(at => at+16 <= size && magic(b,at,'TMR SEGA')) ?? -1;
    if (headerOffset < 0 && (!segaStart(b) || header(b,null,true))) throw bad();
    return {system:ext,format:headerOffset < 0 ? 'ROM' : 'TMR SEGA',region:headerOffset < 0 ? 0 : b[headerOffset+15] >>> 4,
      headerOffset,romOffset:0,warnings:[]};
  }
  // Without the mark: the Z80 starts at the first byte, nearly always by closing interrupts (DI, IM 1) or with a jump.
  function segaStart(b) {
    if (b.every(v => v === b[0])) return false;
    let i = 0;
    while (i < 16 && b[i] === 0) i++;
    const head = b.subarray(i,i+8);
    return head.includes(0xf3) || head.some((v,n) => v === 0xed && head[n+1] === 0x56) || [0xc3,0x18,0x31,0x3e,0x21,0xaf,0xed].includes(head[0]);
  }

  // Mega Drive: "SEGA" at 0x100 (some games put a space before it). A Super Magic Drive copier file
  // (.smd) has a 512-byte header and keeps each 16 KiB block as odd bytes, then even bytes.
  function mdHeader(b,size,ext) {
    const copier = size % 0x4000 === 512 && b.length >= 0x4200 && (ext === 'smd' || b[8] === 0xaa && b[9] === 0xbb);
    if (size < 512 || ext === 'smd' && !copier) throw fail('MD_SIZE',T("메가드라이브 파일의 크기가 올바르지 않습니다. 파일이 잘렸는지 확인하세요."));
    if (size > 0x1000000+512) throw fail('MD_SIZE',T("지원하는 게임 용량을 넘었습니다."));
    let head = b;
    if (copier) {
      head = new Uint8Array(0x400);
      for (let i = 0; i < 0x200; i++) { head[2*i] = b[0x2200+i]; head[2*i+1] = b[0x200+i]; }
    }
    const text = (at,n) => Array.from(head.subarray(at,at+n),v => v >= 32 && v < 127 ? String.fromCharCode(v) : ' ').join('').replace(/\s+/g,' ').trim();
    const machine = text(0x100,16);
    if (/^SEGA ?(32X|PICO)/.test(machine)) throw fail('MD_MACHINE',T("32X와 피코 게임은 지원하지 않습니다."));
    const warnings = magic(head,0x100,'SEGA') || magic(head,0x101,'SEGA') ? [] : [T("메가드라이브 게임 표시(SEGA)가 없습니다."),T("직접 만든 홈브루인지 확인한 뒤 열어 주세요.")];
    return {system:'md',format:copier ? 'SMD' : 'MD',romOffset:copier ? 512 : 0,warnings,
      gameTitle:warnings.length ? '' : text(0x150,48) || text(0x120,48),code:warnings.length ? '' : text(0x183,11)};
  }
  // PC Engine HuCards have no header. The size is whole 8 KiB banks (a copier may add 512 bytes) and
  // the first bank ends with the start address, in the E000-FFFF page. American cards are often
  // dumped with the bits of every byte in reverse order.
  function pceHeader(b,size,ext) {
    const romOffset = size % 0x2000;
    if (romOffset !== 0 && romOffset !== 512 || size-romOffset < 0x2000) {
      throw fail('PCE_SIZE',T("PC 엔진 파일의 크기가 올바르지 않습니다. 파일이 잘렸는지 확인하세요."));
    }
    if (size > 0x800000+512) throw fail('PCE_SIZE',T("지원하는 게임 용량을 넘었습니다."));
    const high = b[romOffset+0x1fff];
    const warnings = high >= 0xe0 && high < 0xff || (high & 7) === 7 && high !== 0xff ? [] : [T("직접 만든 홈브루인지 확인한 뒤 열어 주세요.")];
    return {system:'pce',format:ext === 'sgx' ? 'SuperGrafx' : 'HuCard',romOffset,warnings};
  }

  function checksum(b,start,end,seed) {
    for (let i = start; i < end; i++) seed -= b[i];
    return (seed & 255) === b[end];
  }
  function gbLength(code) {
    if (code <= 8) return 32768 * 2 ** code;
    return ({0x52:72,0x53:80,0x54:96}[code] || 0) * 16384;
  }
  function branch(b) {
    if (b[3] !== 0xea) return -1;
    const immediate = b[0] | b[1] << 8 | b[2] << 16;
    return 8 + ((immediate << 8) >> 6);
  }
  function header(b,hint,strict = false) {
    const target = branch(b);
    const fixed = b[0xb2] === 0x96;
    const arm = target >= 0 && target < MAX;
    const gbaOK = b.length >= 0xc0 && checksum(b,0xa0,0xbd,-0x19);
    const size = gbLength(b[0x148]);
    const flag = b[0x143];
    const color = flag === 0x80 || flag === 0xc0;
    const gbOK = b.length >= HEADER && checksum(b,0x134,0x14d,-25);
    const validGB = gbOK && size && (color || flag < 128);
    const warnings = [];
    if ((arm && fixed && gbaOK) || (!strict && !validGB &&
        ((arm && (fixed || gbaOK || hint === 'gba')) || (fixed && gbaOK)))) {
      if (b.length < 0xc0) throw fail('TRUNCATED',T("GBA 헤더가 잘렸습니다."));
      if (!arm) warnings.push(T("시작 ARM 분기 명령이 올바르지 않습니다."));
      if (!fixed) warnings.push(T("GBA 고정값이 다릅니다."));
      if (!gbaOK) warnings.push(T("GBA 헤더 체크섬이 다릅니다."));
      return {system:'gba', mapper:b[0xac] === 0x4d, target, warnings};
    }
    if (validGB || (!strict && (hint === 'gb' || hint === 'gbc' || gbOK))) {
      if (b.length < HEADER) throw fail('TRUNCATED',T("GB 헤더가 잘렸습니다."));
      if (!size) throw fail('SIZE_CODE',T("GB 용량 코드가 잘못되었거나 지원되지 않습니다."));
      if (!gbOK) warnings.push(T("GB 헤더 체크섬이 다릅니다."));
      if (flag >= 128 && !color) warnings.push(T("GB 기종 표시가 올바르지 않습니다."));
      return {system:color ? 'gbc' : 'gb', size, warnings};
    }
    if (!strict && hint === 'gba' && b.length < 0xc0) throw fail('TRUNCATED',T("GBA 헤더가 잘렸습니다."));
    return null;
  }
  // Explicit bundle exploration only. Even a fully valid header could be
  // an embedded program. Never infer an ordinary GBA's length from one.
  function boundary(data,start) {
    for (let i = start; i + 0xc0 <= data.length; i += 1024) {
      if (data[i+3] !== 0xea && !gbLength(data[i+0x148])) continue;
      const b = data.subarray(i,i+HEADER);
      const h = header(b,null,true);
      if (!h) continue;
      if (h.system === 'gba' || b[0x100] === 0xc3 || b[0x101] === 0xc3 ||
          b.subarray(0x134,0x143).every(v => !v || (v >= 32 && v < 127))) return i;
    }
    return data.length;
  }

  // probeFrom is a relative byte offset, or Infinity for an indivisible
  // range. A proposed boundary must include the ARM destination word.
  async function walk(s,offset,limit,probeFrom,gap,job,head,observe) {
    let size = 0, proof = new Uint8Array(32), fill;
    const whole = !gap && probeFrom === Infinity;
    for await (const block of blocks(s,offset,limit,whole,job)) {
      // The header used to choose the range and warnings must also be the
      // header included in its proof, even if the provider kept its metadata.
      if (!size && head && !same(head,block.subarray(0,head.length))) throw changed();
      const start = Math.max(0,probeFrom-size);
      const n = start < block.length ? boundary(block,start) : block.length;
      if (n) {
        const data = block.subarray(0,n);
        if (observe) observe(data,size);
        if (!size) fill = data[0];
        if ((fill === 0 || fill === 255) && !data.every(v => v === fill)) fill = -1;
        if (!gap) proof = await extend(proof,data,job);
        size += n;
        await job.progress('scan',offset+size,s.size);
      }
      if (n !== block.length) break;
    }
    return {size,proof,fill};
  }
  function problem(offset,size,e) {
    return {kind:'issue',offset,size,code:e.code,description:e.message};
  }
  // These formats are indivisible, even during explicit GB/GBA bundle
  // exploration. Validate a bounded prefix before walking the exact range.
  async function inspectConsole(s,job,system = consoleTypes[s.ext]) {
    const limit = system === 'snes' ? 0x10200 : system === 'nes' ? 64 : 0x8000;
    const b = await chunk(s,0,Math.min(limit,s.size),job);
    if (container(b,s.ext) === 'zip') throw mismatch('ZIP');
    if (system !== 'nes' && magic(b,0,'NES\x1a')) throw mismatch('NES');
    const info = system === 'nds' ? RetroNds.header(b,s.size) : system === 'nes' ? nesHeader(b,s.size) :
      system === 'snes' ? snesHeader(b,s.size) : system === 'md' ? mdHeader(b,s.size,s.ext) :
      system === 'pce' ? pceHeader(b,s.size,s.ext) : segaHeader(b,s.size,s.ext);
    const sums = [];
    const {partialChecksum,...fields} = info;
    const observe = partialChecksum == null ? null : (data,start) => {
      for (let i = Math.max(0,info.romOffset-start); i < data.length; i++) {
        const chip = (start+i-info.romOffset) >>> 19; // 512 KiB
        sums[chip] = (sums[chip] || 0) + data[i];
      }
    };
    const {size,proof} = await walk(s,0,s.size,Infinity,false,job,b,observe);
    stable(s);
    if (size !== s.size) throw short();
    const stale = !!observe && mirroredSum(sums) !== partialChecksum;
    return [entry(s,{...fields,...(stale ? {checksumMismatch:true} : {}),kind:'cartridge',method:'slice',offset:0,size,exclusions:[]},proof)];
  }
  // A renamed console image must not enter the permissive GB warning
  // path or yield embedded GB games in bundle mode. Prefer a real legacy
  // header to interior signatures, as with the existing GBA bank rules.
  async function checkExtension(s,head,job) {
    if (magic(head,0,'NES\x1a')) throw mismatch('NES');
    if (s.size < 8192 || s.size > 0x800200 || header(head,null,true)) return;
    for (const p of segaSlots) {
      if (p+16 <= s.size && magic(await chunk(s,p,16,job),0,'TMR SEGA')) throw mismatch('TMR SEGA');
    }
    const prefix = s.size % 0x8000;
    if (prefix !== 0 && prefix !== 512) return;
    for (const p of [prefix+0x7fc0,prefix+0xffc0]) {
      if (p+64 > s.size) break;
      const h = await chunk(s,p,64,job);
      if (h[21] >= 0x20 && h[21] <= 0x35 && h[23] >= 5 && h[23] <= 13 &&
          word(h,60) >= 0x8000 && ((word(h,28)^word(h,30)) === 0xffff ||
          blankSnesChecksum(h,0))) throw mismatch('SNES');
    }
  }
  async function inspect(s,job,builtin,bundle = false) {
    const list = [];
    let at = 0, previous;
    await job.progress('scan',0,s.size);
    if (!builtin && Object.hasOwn(consoleTypes,s.ext)) return inspectConsole(s,job);
    if (!builtin && looseBin(s.name,s.size)) {
      const b = await chunk(s,0x100,16,job);
      if (magic(b,0,'SEGA') || magic(b,1,'SEGA')) return inspectConsole(s,job,'md');
    }
    while (at < s.size) {
      const left = s.size - at;
      const head = await chunk(s,at,Math.min(HEADER,left),job);
      if (!at && container(head,s.ext) === 'zip') {
        return [entry(s,{kind:'zip',method:'zip',offset:0,size:s.size,
          description:T("ZIP 묶음입니다. 내부 파일 검사는 별도 단계에서 지원합니다.")})];
      }
      if (!at && !builtin) await checkExtension(s,head,job);
      let h, failure;
      try {
        h = header(head,at ? null : s.hint);
      } catch (e) {
        if (!e.code) throw e;
        failure = e;
      }
      if (builtin) {
        if (branch(head) !== 0xc0) throw fail('BUILTIN',T("내장 예제의 시작 주소가 다릅니다."));
        h = {system:'gba',target:0xc0,warnings:[]};
      }
      if (!h) {
        // Unknown bytes are not evidence of a new game. In normal mode
        // resume only at the next regular bank, not at an interior match.
        const gap = await walk(s,at,bundle ? left : Math.min(left,MAX),
          bundle ? 1024 : Infinity,true,job);
        if (previous && (gap.fill === 0 || gap.fill === 255)) {
          const reason = gap.fill ? T("FF 여분") : T("00 여분");
          previous.exclusions.push({offset:at,size:gap.size,reason});
        } else {
          const reason = failure || fail('UNKNOWN',at ?
            T("알 수 없는 추가 데이터입니다. 일반 GBA의 한 게임 한도는 32 MiB입니다.") :
            T("게임 형식을 확인할 수 없습니다."));
          list.push(problem(at,gap.size,reason));
          if (previous) previous.warnings.push(T("뒤에 알 수 없는 구간이 있습니다. 표시된 게임 범위만 엽니다."));
          previous = null;
        }
        at += gap.size;
        continue;
      }
      const extended = h.mapper && left > MAX;
      const limit = h.size || (extended ? MAX * 2 : MAX);
      // Apply the same policy to every cartridge, including the last short
      // one after a full 32 MiB bank. GB/GBC and mapper lengths are fixed.
      const explore = bundle && !builtin && !extended && h.system === 'gba';
      const probeFrom = explore ? Math.max(1,Math.ceil((h.target+4)/1024))*1024 : Infinity;
      const {size,proof,fill} = await walk(s,at,Math.min(left,limit),probeFrom,false,job,head);
      let issue;
      if (h.size && size !== h.size) issue = fail('TRUNCATED',T("GB 헤더에 적힌 용량보다 파일이 짧습니다."));
      else if (extended && size !== limit) issue = fail('MAPPER_SIZE',T("확장 GBA는 64 MiB 전체가 필요합니다. 잘렸거나 지원하지 않는 용량입니다."));
      else if (h.target >= 0 && h.target + 4 > size) issue = fail('TRUNCATED',T("시작 명령이 가리키는 부분이 잘렸습니다."));
      else if (fill === 0 || fill === 255) issue = fail('EMPTY_DATA',T("빈 값만 있어 실행할 게임이 없습니다."));
      if (issue) {
        list.push(problem(at,size,issue));
        previous = null;
      } else if (previous && previous.size === size && previous.system === h.system &&
                 same(previous.proof,proof)) {
        previous.exclusions.push({offset:at,size,reason:T("전체 내용이 동일한 반복 미러")});
      } else {
        if (!at && s.hint && s.hint !== h.system) h.warnings.push(T("확장자와 헤더 기종이 다릅니다. 헤더 기종으로 엽니다."));
        if (h.warnings.length) h.warnings.push(T("직접 만든 홈브루인지 확인한 뒤 열어 주세요."));
        previous = {kind:'cartridge',system:h.system,offset:at,size,proof,
          method:builtin ? 'builtin' : extended ? 'mapper' : 'slice',
          warnings:h.warnings,exclusions:[]};
        list.push(previous);
      }
      at += size;
    }
    stable(s);
    if (list.length === 1 && list[0].kind === 'issue') throw fail(list[0].code,list[0].description);
    return list.map(({proof,...info}) => entry(s,info,proof));
  }

  // UI contract (classic script, no module loader)
  // const entries = await RetroCarts.scan(file, {signal,onProgress});
  // Normal open preserves each GBA range, including embedded headers.
  // Only for the separate "합본으로 살펴보기" action:
  // const candidates = await RetroCarts.scan(file, {bundle:true,signal,onProgress});
  // Show these as guesses for selection. Never replace the normal entries
  // or open a guessed segment automatically. Both lists work with read().
  // const e = entries[index]; // render name, description and warnings via textContent
  // if (e.kind === 'zip') ... // route the original File to the future ZIP handler
  // if (e.kind === 'issue') ... // show excluded range, never open it
  // const cart = await RetroCarts.read(e, {signal,onProgress,confirm:userApproved});
  // const next = await RetroEngines.open(cart.system, cart.bytes, {signal});
  // Only swap after success. cart.id is lowercase SHA-256 of cart.bytes.
  //
  // e.read(options) is equivalent. Pass confirm:true only after the user
  // accepts e.warnings when e.requiresConfirmation. Offsets/sizes are bytes.
  // onProgress({phase,loaded,total}) reports scan/read/hash separately.
  // Starting another operation supersedes pending work (AbortError).
  // Keep original entries in memory. Copies cannot reopen the source.
  function entry(s,info,proof) {
    if (proof) {
      const type = info.method === 'mapper' ? T("확장 GBA") :
        info.method === 'builtin' ? T("내장 홈브루") : info.system.toUpperCase();
      const omitted = info.exclusions.map(x => T("{0} {1}바이트 제외", [x.reason, x.size]));
      const detail = info.system === 'nds' ? ' '+[info.gameTitle,info.code].filter(Boolean).join(' · ') : info.system === 'snes' ? T(" {0}{1}{2} · 본문 시작 {3} · 내부 헤더 {4}", [info.format, info.interleaved ? T(" 교차 배열") : '', info.checksumMismatch ? T(" · 체크섬 불일치(개조판 추정)") : '', info.romOffset, info.headerOffset]) :
        info.system === 'nes' ? T(" {0} · 매퍼 {1}", [info.format, info.mapper]) : '';
      info.description = [T("{0} · 시작 {1} · {2}바이트", [type + detail, info.offset, info.size]), ...omitted].join(' · ');
    }
    const item = Object.freeze({
      name:s.name,system:null,method:'none',...info,
      warnings:Object.freeze(info.warnings || []),
      exclusions:Object.freeze((info.exclusions || []).map(x => Object.freeze(x))),
      requiresConfirmation:!!info.warnings?.length,
      read:options => read(item,options)
    });
    if (proof) refs.set(item,{s,proof});
    return item;
  }
  function scan(file,options = {}) {
    return request(options,job => {
      if (!file || typeof file.slice !== 'function') throw fail('FILE',T("읽을 파일을 선택해 주세요."));
      const size = file.size;
      if (!Number.isSafeInteger(size) || size < 0) throw fail('SIZE',T("파일 크기를 정확히 확인할 수 없습니다."));
      if (!size) throw fail('EMPTY',T("빈 파일입니다."));
      const name = String(file.name || T("이름 없는 파일"));
      const ext = extension(name);
      const hint = ext === 'agb' || ext === 'gba' ? 'gba' : ext === 'gbc' || ext === 'gb' ? ext : null;
      const bundle = options.bundle === true;
      return inspect({file,size,name,hint,ext,modified:file.lastModified,bundle},job,false,bundle);
    });
  }
  // Only the trusted in-app arrays from rom.js use this explicit path.
  // scanBuiltin(builtins[i], options) returns the same entry array as scan.
  function scanBuiltin(demo,options = {}) {
    return request(options,job => {
      if (!(demo?.bytes instanceof Uint8Array) || demo.bytes.length !== 81920) {
        throw fail('BUILTIN',T("내장 예제의 형식이나 크기가 다릅니다."));
      }
      const file = new Blob([demo.bytes]);
      const name = String(demo.name || demo.title || T("내장 예제"));
      return inspect({file,size:file.size,name},job,true);
    });
  }
  // A game the core reads itself (PlayStation discs): the entry holds only the short text that
  // names its content, so its ID, saves and checks work like a cartridge's.
  function disc(name,system,text) {
    return request({},async job => {
      const file = new File([text],String(name || system));
      const s = {file,size:file.size,name:file.name,hint:null,ext:null,modified:file.lastModified,bundle:false};
      const proof = await extend(new Uint8Array(32),await chunk(s,0,s.size,job),job);
      return entry(s,{kind:'cartridge',system,offset:0,size:s.size,method:'slice',warnings:[],exclusions:[]},proof);
    });
  }
  // The picked file behind a checked entry, so the Android app can hand that same file to the
  // VuvoRetro Engine app. Entries without a picked file (built-in demos) have none.
  function source(item) {
    const ref = refs.get(item);
    return ref?.s?.file ? {file:ref.s.file,bundle:!!ref.s.bundle} : null;
  }
  // A folder entry must have a plausible hardware header. Manual imports
  // retain the separate homebrew warnings and full verification.
  async function libraryHeader(b,size,name){
    const ext=extension(name);
    if(ext==='gb'||ext==='gbc'){
      if(b.length<HEADER||!checksum(b,0x134,0x14d,-25))return null;
      const capacity=gbLength(b[0x148]);
      if(!capacity||size<capacity||size>0x800000)return null;
      const logo=new Uint8Array(await crypto.subtle.digest('SHA-256',b.subarray(0x104,0x134)));
      if(Array.from(logo,v=>v.toString(16).padStart(2,'0')).join('')!=='daf4cabdc852baa0291849203f0b41fd0b4ecd58e0d7aff4a509f5de4d7f9a2e')return null;
      return (b[0x143]&128)?'gbc':'gb';
    }
    if(ext==='gba'||ext==='agb'){
      const at=branch(b);
      return b.length>=192&&at>=0&&at<size&&b[178]===150&&checksum(b,160,189,-25)?'gba':null;
    }
    const system=ext==='bin'?'md':consoleTypes[ext];
    if(!system)return null;
    const info=system==='nds'?RetroNds.header(b,size):system==='nes'?nesHeader(b,size):
      system==='snes'?snesHeader(b,size):system==='md'?mdHeader(b,size,ext):
      system==='pce'?pceHeader(b,size,ext):segaHeader(b,size,ext);
    return ((system==='md'||system==='pce')&&info.warnings?.length)?null:system;
  }
  globalThis.RetroCarts = Object.freeze({libraryHeader,scan,scanBuiltin,disc,read,accepts,looseBin,filterFiles,source});
})();
