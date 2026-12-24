(() => {
  'use strict';
  // Classic single-disk PKZIP. Only frozen labels leave this closure. No
  // extraction paths, caller-supplied offsets or global file handles.
  const MiB = 1024 * 1024, maxOutput = 128 * MiB, maxIndex = 4 * MiB;
  const handles = new WeakMap();
  const invalid = T("ZIP 구조가 잘못되었거나 손상되었습니다.");
  const fallback = T("압축을 먼저 풀고 원본 게임 파일을 선택하세요.");
  function check(ok,message = invalid) {
    if (!ok) throw new Error(message);
  }
  function live(signal) {
    if (signal?.aborted) throw new DOMException(T("취소했습니다."),'AbortError');
  }
  const tick = () => new Promise(resolve => setTimeout(resolve,0));
  const u16 = (v,p) => v.getUint16(p,true);
  const u32 = (v,p) => v.getUint32(p,true);
  const raw = v => new Uint8Array(v.buffer,v.byteOffset,v.byteLength);
  const equal = (a,b) => a.length === b.length && a.every((n,i) => n === b[i]);
  async function slice(source,start,length,signal) {
    live(signal);
    const {file,size,modified} = source;
    check(start >= 0 && length >= 0 && length <= maxIndex && start + length <= size);
    check(file.size === size && file.lastModified === modified);
    let stop;
    try {
      const piece = file.slice(start,start+length);
      check(piece.size === length);
      const pending = piece.arrayBuffer();
      // Blob reads cannot be interrupted on every platform. Drop ownership
      // immediately on abort, including during the very first header read.
      const data = signal ? await new Promise((resolve,reject) => {
        stop = () => reject(new DOMException(T("취소했습니다."),'AbortError'));
        signal.addEventListener('abort',stop,{once:true});
        Promise.resolve(pending).then(resolve,reject);
        if (signal.aborted) stop();
      }) : await pending;
      live(signal);
      check(file.size === size && file.lastModified === modified && data.byteLength === length);
      return new DataView(data);
    } catch {
      live(signal);
      throw new Error(T("ZIP을 읽지 못했습니다. 파일이 바뀌었거나 잘렸는지 확인하고 다시 선택하세요."));
    } finally {
      if (stop) signal.removeEventListener('abort',stop);
    }
  }

  async function directory(source,signal) {
    const {size} = source;
    check(Number.isSafeInteger(size) && size >= 22);
    let start = size-22, tail = await slice(source,start,22,signal);
    if (u32(tail,0) !== 0x06054b50 || u16(tail,20)) {
      start = Math.max(0,size-65557);
      tail = await slice(source,start,size-start,signal);
    }
    let end = -1;
    for (let p = tail.byteLength-22; p >= 0; p--) {
      if (u32(tail,p) !== 0x06054b50 || start+p+22+u16(tail,p+20) !== size) continue;
      check(end === -1);
      end = p;
    }
    check(end >= 0 && !u32(tail,end+4));
    const count = u16(tail,end+10), bytes = u32(tail,end+12), offset = u32(tail,end+16);
    check(count === u16(tail,end+8) && offset !== 0xffffffff && bytes !== 0xffffffff);
    check(count <= 4096 && bytes <= maxIndex,T("ZIP 목록이 너무 큽니다. {0}", [fallback]));
    check(bytes >= count*46 && offset+bytes === start+end);
    return {count,offset,table:await slice(source,offset,bytes,signal),
      end:raw(tail).slice(end)};
  }

  function extras(v,p,length) {
    const stop = p+length;
    check(stop <= v.byteLength);
    while (p < stop) {
      check(p+4 <= stop);
      const type = u16(v,p), n = u16(v,p+2);
      // No ZIP64, AES, alternate path, Unix link or reparse metadata.
      check(![1,0x9901,0x7075,0x000d,0x756e,0x4453].includes(type),
        T("지원하지 않는 ZIP 확장 정보입니다. {0}", [fallback]));
      p += 4+n;
      check(p <= stop);
    }
  }
  // Cartridges of every machine, and the files of the home computers (msx-files.js, apple2-files.js).
  const takes = (name,size) => RetroCarts.accepts(name,size) ||
    !!globalThis.RetroComputers?.takes(name,size);
  function label(bytes,flags,attributes) {
    let path, warning;
    try {
      path = new TextDecoder('utf-8',{fatal:true}).decode(bytes);
    } catch {
      check(!(flags & 0x800));
      path = new TextDecoder().decode(bytes);
      warning = T("한글 등 일부 글자가 다르게 보일 수 있습니다.");
    }
    check(!/[\\:\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(path));
    const parts = path.split('/'), dir = path.endsWith('/');
    if (dir) parts.pop();
    check(parts.length && parts.every(s => s && !/^[. ]+$/.test(s)));
    const mode = (attributes >>> 16) & 0xf000;
    check(!mode || mode === (dir ? 0x4000 : 0x8000));
    check(!(attributes & 0x400) && (dir || !(attributes & 16)));
    const name = parts[parts.length-1];
    if (dir || parts.some(s => /^__MACOSX$/i.test(s)) || name.startsWith('._')) return;
    check(!/\.(zip|zipx|7z|rar|gz|tar|xz|bz2)$/i.test(name),T("중첩 압축은 지원하지 않습니다. {0}", [fallback]));
    // A label selects a member only. RetroCarts.scan validates its actual bytes.
    if (takes(name)) return {name,warning};
  }
  function records({table:v,count,offset}) {
    let p = 0, packedTotal = 0, total = 0;
    const rows = [];
    for (let i = 0; i < count; i++) {
      check(p+46 <= v.byteLength && u32(v,p) === 0x02014b50);
      const version = u16(v,p+6), flags = u16(v,p+8), method = u16(v,p+10);
      const crc = u32(v,p+16), packed = u32(v,p+20), size = u32(v,p+24);
      const n = u16(v,p+28), extra = u16(v,p+30), comment = u16(v,p+32);
      const at = u32(v,p+42), next = p+46+n+extra+comment;
      check(n && n <= 2048 && next <= v.byteLength && !u16(v,p+34));
      check(version <= 20 && (method === 0 || method === 8) &&
        !(flags & ~(method ? 0x80e : 0x808)),T("지원하지 않는 ZIP 형식입니다. {0}", [fallback]));
      check(![size,packed,at].includes(0xffffffff) && at+30+n+packed <= offset);
      check(method ? packed > 0 : packed === size);
      packedTotal += packed;
      total += size;
      check(packedTotal <= offset && Number.isSafeInteger(total));
      extras(v,p+46+n,extra);
      const bytes = raw(v).subarray(p+46,p+46+n);
      const info = label(bytes,flags,u32(v,p+38));
      if (bytes[n-1] === 47) check(!size && !crc);
      rows.push({info:info && takes(info.name,size) ? info : undefined,version,flags,method,crc,packed,size,at,bytes});
      p = next;
    }
    check(p === v.byteLength && (count ? rows.some(r => !r.at) : offset === 0));
    return rows;
  }
  async function local(source,r,limit,budget,signal) {
    const {at,version,flags,method,bytes,crc,packed,size} = r;
    check(at+30 <= limit);
    const v = await slice(source,at,30,signal);
    check(u32(v,0) === 0x04034b50 && u16(v,4) === version &&
      u16(v,6) === flags && u16(v,8) === method && u16(v,26) === bytes.length);
    const length = bytes.length+u16(v,28), data = at+30+length;
    const tail = limit-data-packed, descriptor = !!(flags & 8);
    check(descriptor ? tail === 12 || tail === 16 : tail === 0);
    check((budget.left -= 30+length+tail) >= 0,T("ZIP 항목 정보가 너무 큽니다. {0}", [fallback]));
    const name = await slice(source,at+30,length,signal);
    check(equal(bytes,raw(name).subarray(0,bytes.length)));
    extras(name,bytes.length,length-bytes.length);
    const fields = [crc,packed,size];
    fields.forEach((value,i) => {
      const actual = u32(v,14+4*i);
      check(actual === value || (descriptor && actual === 0));
    });
    let suffix = new Uint8Array();
    if (descriptor) {
      const d = await slice(source,data+packed,tail,signal);
      check(tail === 12 || u32(d,0) === 0x08074b50);
      fields.forEach((value,i) => check(u32(d,tail-12+4*i) === value));
      suffix = raw(d);
    }
    return {data,header:raw(v),name:raw(name),suffix};
  }

  // Account for every byte up to the central directory. Directory order
  // need not match physical order. Re-read metadata on selection.
  async function list(file,{signal,onProgress} = {}) {
    live(signal);
    const source = {file,size:file.size,modified:file.lastModified};
    const dir = await directory(source,signal), rows = records(dir);
    const sorted = rows.slice().sort((a,b) => a.at-b.at);
    const budget = {left:maxIndex}, result = [];
    for (const [i,r] of sorted.entries()) {
      const limit = sorted[i+1]?.at ?? dir.offset;
      const proof = await local(source,r,limit,budget,signal);
      if (r.info) r.handle = {source,dir,r,limit,proof};
      if (!(i % 32) || i+1 === rows.length) {
        onProgress?.({phase:'list',loaded:i+1,total:rows.length});
        if (i) await tick();
      }
    }
    live(signal);
    check(file.size === source.size && file.lastModified === source.modified,
      T("ZIP이 변경되었습니다. 다시 선택하세요."));
    for (const r of rows) {
      if (!r.info) continue;
      const item = Object.freeze({...r.info,size:r.size,ordinal:result.length+1});
      handles.set(item,r.handle);
      result.push(item);
    }
    return Object.freeze(result);
  }
  async function verify({source,dir,r,limit,proof},signal) {
    const other = await directory(source,signal);
    const now = await local(source,r,limit,{left:maxIndex},signal);
    check(other.offset === dir.offset && equal(other.end,dir.end) &&
      equal(raw(other.table),raw(dir.table)) && now.data === proof.data &&
      ['header','name','suffix'].every(k => equal(proof[k],now[k])),
      T("ZIP이 변경되었습니다. 다시 선택하세요."));
  }
  const crcTable = Uint32Array.from({length:256},(_,x) => {
    for (let j = 0; j < 8; j++) x = (x >>> 1) ^ (x & 1 ? 0xedb88320 : 0);
    return x;
  });
  function decoder(handle,signal) {
    const {source,proof,r} = handle;
    let offset = 0, stopped = false;
    // Bound each native inflation step, even for highly compressible input.
    async function next() {
      if (offset === r.packed) return {done:true};
      const length = Math.min(r.packed-offset,r.method ? 8192 : 262144);
      const part = await slice(source,proof.data+offset,length,signal);
      offset += length;
      return {done:false,value:raw(part)};
    }
    if (!r.method) return {read:next,cancel:async () => {}};
    try {
      const inflate = new DecompressionStream('deflate-raw');
      const stream = new ReadableStream({
        async pull(controller) {
          const chunk = await next();
          if (stopped) return;
          if (chunk.done) controller.close();
          else controller.enqueue(chunk.value);
        },
        cancel() { stopped = true; }
      },{highWaterMark:0});
      return stream.pipeThrough(inflate).getReader();
    } catch {
      throw new Error(T("이 환경에서는 ZIP 압축을 풀 수 없습니다. {0}", [fallback]));
    }
  }

  // unpack validates the selected member only. Pass this File through
  // RetroCarts.scan/read for game headers, range selection and SHA-256.
  async function unpack(item,{signal,onProgress} = {}) {
    live(signal);
    const handle = handles.get(item);
    check(handle,T("목록에서 게임을 다시 선택하세요."));
    const {r} = handle;
    check(r.size > 0,T("빈 게임 파일입니다. 다른 게임을 선택하세요."));
    check(r.size <= maxOutput && r.packed <= 160*MiB,
      T("ZIP에서 한 번에 열 수 있는 게임은 최대 128MiB입니다. {0}", [fallback]));
    await verify(handle,signal);
    live(signal);
    const reader = decoder(handle,signal);
    let cleanup;
    function stop() {
      if (!cleanup) cleanup = reader.cancel().catch(() => {});
      return cleanup;
    }
    signal?.addEventListener('abort',stop,{once:true});
    try {
      let crc = 0xffffffff, loaded = 0, mark = 0;
      // Aggregate decoder fragments into bounded blocks so a fragmented
      // stream cannot grow an array of tiny File parts without limit.
      const parts = [], magic = new Uint8Array(6);
      onProgress?.({phase:'unpack',loaded,total:r.size});
      while (true) {
        live(signal);
        const {done,value} = await reader.read();
        live(signal);
        if (done) break;
        check(value.length <= r.size-loaded && loaded+value.length <= maxOutput,
          T("ZIP에 표시된 크기를 초과해 중단했습니다."));
        if (!value.length) continue;
        if (loaded < magic.length) magic.set(value.subarray(0,magic.length-loaded),loaded);
        for (let i = 0; i < value.length; i++) {
          crc = (crc >>> 8) ^ crcTable[(crc ^ value[i]) & 255];
        }
        for (let p = 0; p < value.length;) {
          const pos = loaded % MiB;
          if (!pos) parts.push(new Uint8Array(Math.min(MiB,r.size-loaded)));
          const take = Math.min(MiB-pos,value.length-p);
          parts[parts.length-1].set(value.subarray(p,p+take),pos);
          p += take;
          loaded += take;
        }
        if (loaded-mark >= MiB || loaded === r.size) {
          mark = loaded;
          onProgress?.({phase:'unpack',loaded,total:r.size});
          await tick();
        }
      }
      check(loaded === r.size && ((~crc) >>> 0) === r.crc,
        T("ZIP의 게임 크기나 CRC가 맞지 않습니다. 원본을 다시 확인하세요."));
      const prefix = String.fromCharCode(...magic);
      check(!/^(PK(?:\x03\x04|\x05\x06|\x07\x08)|7z\xbc\xaf|Rar!|\x1f\x8b|BZh|\xfd7zXZ)/.test(prefix),
        T("중첩 압축은 지원하지 않습니다. {0}", [fallback]));
      await verify(handle,signal);
      live(signal);
      return new File(parts,item.name,{type:'application/octet-stream'});
    } catch (e) {
      live(signal);
      if (e instanceof TypeError || e instanceof RangeError || e instanceof DOMException) {
        throw new Error(T("압축을 풀 수 없습니다. {0}", [fallback]));
      }
      throw e;
    } finally {
      signal?.removeEventListener('abort',stop);
      await stop();
      reader.releaseLock?.();
      live(signal);
    }
  }
  // Stop the existing bounded decoder as soon as the header has arrived.
  // Full CRC and identity verification still take place at launch.
  async function prefix(item,length,signal){
    const handle=handles.get(item);
    check(handle&&length>0&&length<=0x10200&&length<=handle.r.size);
    const reader=decoder(handle,signal),bytes=new Uint8Array(length);
    try{
      for(let pos=0;pos<length;){
        live(signal);
        const {done,value}=await reader.read();
        check(!done&&value?.length);
        const take=Math.min(length-pos,value.length);
        bytes.set(value.subarray(0,take),pos);pos+=take;
      }
      return bytes;
    }finally{await reader.cancel().catch(()=>{});reader.releaseLock?.()}
  }
  globalThis.RetroArchives = Object.freeze({list,unpack,prefix});
})();
