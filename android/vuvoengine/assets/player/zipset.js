(() => {
  'use strict';
  // Classic single-disk PKZIP, every regular member. Same safety rules as
  // web/archives.js (labels, extras, local/central agreement, byte accounting,
  // nested archives, bounded inflation, change detection). Arcade sets need the
  // whole member list and the actual content of each member, never a name only.
  // Bytes are hashed while streaming and are not retained unless unpack is asked.
  // Only frozen labels leave this closure: no paths, offsets or file handles.
  const MiB = 1024 * 1024, maxMember = 128 * MiB, maxIndex = 4 * MiB;
  const handles = new WeakMap();
  const invalid = T("ZIP 구조가 잘못되었거나 손상되었습니다.");
  // Arcade sets are read only from a ZIP: unpacked loose files cannot stand in for one.
  const fallback = T("아케이드 게임은 손상되지 않은 일반 ZIP(한 겹, 암호·분할 없음)이 필요합니다. 압축을 푼 낱개 파일로는 열 수 없습니다.");
  function check(ok,message = invalid) {
    if (!ok) throw new Error(message);
  }
  function live(signal) {
    if (signal?.aborted) throw new DOMException(T("취소했습니다."),'AbortError');
  }
  // Give the page a turn about every 12ms of work. A message turn is not clamped like a
  // nested setTimeout(0) (4ms each), which made many small members slow.
  // Each turn uses its own channel, closed as soon as it has answered: no port stays open
  // between turns (in Node an open port would keep the process from ending).
  let turn = 0;
  function tick() {
    const now = performance.now();
    if (now - turn < 12) return null;
    return new Promise(resolve => {
      const done = () => { turn = performance.now(); resolve(); };
      if (typeof MessageChannel !== 'function') return void setTimeout(done,0);
      const {port1,port2} = new MessageChannel();
      port1.onmessage = () => { port1.close(); port2.close(); done(); };
      port2.postMessage(0);
    });
  }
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

  // Sequential reads through one ZIP. A request inside the last read is served from it,
  // otherwise one new read of up to `ahead` bytes (never past `limit`) starts there.
  // ahead = 0: every request is a fresh read of the file.
  // ahead may also be a function (start,length) => bytes to read.
  function reader(source,signal,ahead = 0,limit = source.size) {
    let at = -1, bytes = null;
    return async (start,length) => {
      if (bytes && start >= at && start+length <= at+bytes.length) {
        live(signal);
        return new DataView(bytes.buffer,bytes.byteOffset+start-at,length);
      }
      const want = typeof ahead === 'function' ? ahead(start,length) : ahead;
      const n = want ? Math.max(length,Math.min(want,limit-start,maxIndex)) : length;
      bytes = raw(await slice(source,start,n,signal)); at = start;
      return new DataView(bytes.buffer,bytes.byteOffset,length);
    };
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
      check(![1,0x9901,0x7075,0x000d,0x756e,0x4453].includes(type),
        T("지원하지 않는 ZIP 확장 정보입니다. {0}", [fallback]));
      p += 4+n;
      check(p <= stop);
    }
  }
  // Same label rules as web/archives.js, but every regular file is a member.
  function label(bytes,flags,attributes) {
    let path, warning;
    try {
      path = new TextDecoder('utf-8',{fatal:true}).decode(bytes);
    } catch {
      check(!(flags & 0x800));
      path = new TextDecoder().decode(bytes);
      warning = T("한글 등 일부 글자가 다르게 보일 수 있습니다.");
    }
    check(!/[\\:\x00-\x1f\x7f‪-‮⁦-⁩]/.test(path));
    const parts = path.split('/'), dir = path.endsWith('/');
    if (dir) parts.pop();
    check(parts.length && parts.every(s => s && !/^[. ]+$/.test(s)));
    const mode = (attributes >>> 16) & 0xf000;
    check(!mode || mode === (dir ? 0x4000 : 0x8000));
    check(!(attributes & 0x400) && (dir || !(attributes & 16)));
    const name = parts[parts.length-1];
    if (dir || parts.some(s => /^__MACOSX$/i.test(s)) || name.startsWith('._')) return;
    check(!/\.(zip|zipx|7z|rar|gz|tar|xz|bz2)$/i.test(name),T("중첩 압축은 지원하지 않습니다. {0}", [fallback]));
    return {name,depth:parts.length-1,warning};
  }
  function records({table:v,count,offset}) {
    let p = 0, packedTotal = 0, total = 0;
    const rows = [], names = new Set();
    for (let i = 0; i < count; i++) {
      check(p+46 <= v.byteLength && u32(v,p) === 0x02014b50);
      const version = u16(v,p+6), flags = u16(v,p+8), method = u16(v,p+10);
      const crc = u32(v,p+16), packed = u32(v,p+20), size = u32(v,p+24);
      const n = u16(v,p+28), extra = u16(v,p+30), comment = u16(v,p+32);
      const at = u32(v,p+42), next = p+46+n+extra+comment;
      check(n && n <= 2048 && next <= v.byteLength && !u16(v,p+34));
      // Some early writers leave the deflate option bit on stored entries. Only this exact combination is inert.
      // Packed size, both headers, stream boundaries and all member digests still have to match.
      const legacyStored = version === 10 && method === 0 && flags === 2;
      check(version <= 20 && (method === 0 || method === 8) &&
        (legacyStored || !(flags & ~(method ? 0x80e : 0x808))),T("지원하지 않는 ZIP 형식입니다. {0}", [fallback]));
      check(![size,packed,at].includes(0xffffffff) && at+30+n+packed <= offset);
      check(method ? packed > 0 : packed === size);
      packedTotal += packed;
      total += size;
      check(packedTotal <= offset && Number.isSafeInteger(total));
      extras(v,p+46+n,extra);
      const bytes = raw(v).subarray(p+46,p+46+n);
      const info = label(bytes,flags,u32(v,p+38));
      if (bytes[n-1] === 47) check(!size && !crc);
      // A set member is found by its file name. Two members that differ only
      // by folder or letter case would make that name ambiguous.
      if (info) {
        const key = info.name.toLowerCase();
        check(!names.has(key),T("ZIP 안에 이름이 같은 파일이 있습니다. 원본 파일을 다시 확인하세요."));
        names.add(key);
      }
      rows.push({info,version,flags,method,crc,packed,size,at,bytes});
      p = next;
    }
    check(p === v.byteLength && (count ? rows.some(r => !r.at) : offset === 0));
    return rows;
  }
  async function local(read,r,limit,budget) {
    const {at,version,flags,method,bytes,crc,packed,size} = r;
    check(at+30 <= limit);
    const v = await read(at,30);
    check(u32(v,0) === 0x04034b50 && u16(v,4) === version &&
      u16(v,6) === flags && u16(v,8) === method && u16(v,26) === bytes.length);
    const length = bytes.length+u16(v,28), data = at+30+length;
    const tail = limit-data-packed, descriptor = !!(flags & 8);
    check(descriptor ? tail === 12 || tail === 16 : tail === 0);
    check((budget.left -= 30+length+tail) >= 0,T("ZIP 항목 정보가 너무 큽니다. {0}", [fallback]));
    const name = await read(at+30,length);
    check(equal(bytes,raw(name).subarray(0,bytes.length)));
    extras(name,bytes.length,length-bytes.length);
    const fields = [crc,packed,size];
    fields.forEach((value,i) => {
      const actual = u32(v,14+4*i);
      check(actual === value || (descriptor && actual === 0));
    });
    let suffix = new Uint8Array();
    if (descriptor) {
      const d = await read(data+packed,tail);
      check(tail === 12 || u32(d,0) === 0x08074b50);
      fields.forEach((value,i) => check(u32(d,tail-12+4*i) === value));
      suffix = raw(d).slice();
    }
    // Copies: a proof never holds on to a larger read.
    return {data,header:raw(v).slice(),name:raw(name).slice(),suffix};
  }

  // List every regular member. All bytes up to the central directory are
  // accounted for; order is by the directory, as in web/archives.js.
  async function members(file,{signal,onProgress} = {}) {
    live(signal);
    const source = {file,size:file.size,modified:file.lastModified};
    const dir = await directory(source,signal), rows = records(dir);
    const sorted = rows.slice().sort((a,b) => a.at-b.at);
    // One read covers as many of the following local headers as fit in 1MiB (with a member's
    // data when it ends in a data descriptor); a header far from the next one is read on its
    // own, so the data of large members is not read while listing.
    const budget = {left:maxIndex}, result = [];
    const read = reader(source,signal,start => {
      let lo = 0, hi = sorted.length, end = start;
      while (lo < hi) { const mid = (lo+hi) >> 1; if (sorted[mid].at < start) lo = mid+1; else hi = mid; }
      for (let j = Math.max(0,lo-1); j < sorted.length; j++) {
        const r = sorted[j];
        const stop = Math.min(r.flags & 8 ? sorted[j+1]?.at ?? dir.offset : r.at+30+r.bytes.length+1024,dir.offset);
        if (stop-start > MiB) break;
        end = Math.max(end,stop);
      }
      return end-start;
    },dir.offset);
    for (const [i,r] of sorted.entries()) {
      const limit = sorted[i+1]?.at ?? dir.offset;
      const proof = await local(read,r,limit,budget);
      if (r.info) r.handle = {source,dir,r,limit,proof};
      if (!(i % 32) || i+1 === rows.length) onProgress?.({phase:'list',loaded:i+1,total:rows.length});
      await tick();
    }
    live(signal);
    check(file.size === source.size && file.lastModified === source.modified,
      T("ZIP이 변경되었습니다. 다시 선택하세요."));
    for (const r of rows) {
      if (!r.info) continue;
      const {name,depth,warning} = r.info;
      const item = Object.freeze({name,depth,warning,size:r.size,
        crc:r.crc.toString(16).padStart(8,'0'),ordinal:result.length+1});
      handles.set(item,r.handle);
      result.push(item);
    }
    return Object.freeze(result);
  }
  // The bytes listed are still the bytes there: the whole central directory with its end
  // record, and this member's local header, name and data descriptor, compared byte for byte.
  async function verify({source,dir,r,proof},signal) {
    const changed = T("ZIP이 변경되었습니다. 다시 선택하세요.");
    const table = raw(dir.table), whole = table.length + dir.end.length;
    check(source.size - dir.offset === whole,changed);
    const parts = whole <= maxIndex ? [raw(await slice(source,dir.offset,whole,signal))] :
      [raw(await slice(source,dir.offset,table.length,signal)),raw(await slice(source,dir.offset+table.length,dir.end.length,signal))];
    const now = parts.length === 1 ? parts[0] : null;
    check(now ? equal(now.subarray(0,table.length),table) && equal(now.subarray(table.length),dir.end) :
      equal(parts[0],table) && equal(parts[1],dir.end),changed);
    const head = await slice(source,r.at,proof.data-r.at,signal);
    check(equal(raw(head).subarray(0,30),proof.header) && equal(raw(head).subarray(30),proof.name),changed);
    if (proof.suffix.length) check(equal(raw(await slice(source,proof.data+r.packed,proof.suffix.length,signal)),proof.suffix),changed);
  }
  const crcTable = Uint32Array.from({length:256},(_,x) => {
    for (let j = 0; j < 8; j++) x = (x >>> 1) ^ (x & 1 ? 0xedb88320 : 0);
    return x;
  });
  // Same CRC-32, four bytes per step (slicing-by-4 tables).
  const crc4 = [crcTable,new Uint32Array(256),new Uint32Array(256),new Uint32Array(256)];
  for (let i = 0; i < 256; i++) for (let t = 1; t < 4; t++) {
    const c = crc4[t-1][i];
    crc4[t][i] = (c >>> 8) ^ crcTable[c & 255];
  }
  function crcUpdate(crc,v) {
    const [t0,t1,t2,t3] = crc4;
    let i = 0;
    for (const n = v.length-3; i < n; i += 4) {
      crc ^= v[i] | (v[i+1] << 8) | (v[i+2] << 16) | (v[i+3] << 24);
      crc = t3[crc & 255] ^ t2[(crc >>> 8) & 255] ^ t1[(crc >>> 16) & 255] ^ t0[crc >>> 24];
    }
    for (; i < v.length; i++) crc = (crc >>> 8) ^ crcTable[(crc ^ v[i]) & 255];
    return crc >>> 0;
  }
  function decoder(handle,read) {
    const {proof,r} = handle;
    let offset = 0, stopped = false;
    async function next() {
      if (offset === r.packed) return {done:true};
      // Deflated input in pieces of about 1/1024 of the declared size (16KiB..256KiB): one
      // piece can never inflate to much more than the member itself may be.
      const length = Math.min(r.packed-offset,r.method ? Math.min(256*1024,Math.max(16384,Math.ceil(r.size/1024))) : 1024*1024);
      const part = await read(proof.data+offset,length);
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

  // Streaming SHA-1 (FIPS 180-4). Identifies dumps alongside CRC-32; it is a
  // content fingerprint here, not a security boundary.
  function sha1() {
    const h = Uint32Array.of(0x67452301,0xefcdab89,0x98badcfe,0x10325476,0xc3d2e1f0);
    const w = new Uint32Array(80), block = new Uint8Array(64);
    let used = 0, total = 0;
    function compress(b,o = 0) {
      for (let i = 0; i < 16; i++) w[i] = (b[o+4*i] << 24) | (b[o+4*i+1] << 16) | (b[o+4*i+2] << 8) | b[o+4*i+3];
      for (let i = 16; i < 80; i++) { const x = w[i-3] ^ w[i-8] ^ w[i-14] ^ w[i-16]; w[i] = (x << 1) | (x >>> 31); }
      let a = h[0], b2 = h[1], c = h[2], d = h[3], e = h[4], t;
      // The four rounds of 20 steps, without a branch per step.
      for (let i = 0; i < 20; i++) { t = (((a << 5) | (a >>> 27)) + ((b2 & c) | (~b2 & d)) + 0x5a827999 + e + w[i]) | 0; e = d; d = c; c = (b2 << 30) | (b2 >>> 2); b2 = a; a = t; }
      for (let i = 20; i < 40; i++) { t = (((a << 5) | (a >>> 27)) + (b2 ^ c ^ d) + 0x6ed9eba1 + e + w[i]) | 0; e = d; d = c; c = (b2 << 30) | (b2 >>> 2); b2 = a; a = t; }
      for (let i = 40; i < 60; i++) { t = (((a << 5) | (a >>> 27)) + ((b2 & c) | (b2 & d) | (c & d)) + 0x8f1bbcdc + e + w[i]) | 0; e = d; d = c; c = (b2 << 30) | (b2 >>> 2); b2 = a; a = t; }
      for (let i = 60; i < 80; i++) { t = (((a << 5) | (a >>> 27)) + (b2 ^ c ^ d) + 0xca62c1d6 + e + w[i]) | 0; e = d; d = c; c = (b2 << 30) | (b2 >>> 2); b2 = a; a = t; }
      h[0] += a; h[1] += b2; h[2] += c; h[3] += d; h[4] += e;
    }
    return {
      update(data) {
        total += data.length;
        for (let p = 0; p < data.length;) {
          if (!used && data.length-p >= 64) { compress(data,p); p += 64; continue; }
          const take = Math.min(64-used,data.length-p);
          block.set(data.subarray(p,p+take),used);
          used += take; p += take;
          if (used === 64) { compress(block); used = 0; }
        }
      },
      digest() {
        const bits = total * 8;
        block[used++] = 0x80;
        if (used > 56) { block.fill(0,used); compress(block); used = 0; }
        block.fill(0,used,56);
        const v = new DataView(block.buffer);
        v.setUint32(56,Math.floor(bits / 2 ** 32));
        v.setUint32(60,bits >>> 0);
        compress(block);
        return Array.from(h,x => x.toString(16).padStart(8,'0')).join('');
      }
    };
  }

  // Inflate one member once through `read`. Optionally keep its bytes (bounded blocks).
  // progress(loaded) reports this member's inflated bytes.
  async function inflateMember(handle,read,keep,signal,progress) {
    const {r} = handle;
    check(r.size <= maxMember && r.packed <= 160*MiB,
      T("ZIP 안의 파일 하나는 최대 128MiB까지 확인합니다. {0}", [fallback]));
    const reader = decoder(handle,read);
    let cleanup;
    function stop() {
      if (!cleanup) cleanup = reader.cancel().catch(() => {});
      return cleanup;
    }
    signal?.addEventListener('abort',stop,{once:true});
    try {
      let crc = 0xffffffff, loaded = 0, mark = 0;
      const parts = [], magic = new Uint8Array(6), hash = sha1();
      progress(0);
      while (true) {
        live(signal);
        const {done,value} = await reader.read();
        live(signal);
        if (done) break;
        check(value.length <= r.size-loaded,T("ZIP에 표시된 크기를 초과해 중단했습니다."));
        if (!value.length) continue;
        if (loaded < magic.length) magic.set(value.subarray(0,magic.length-loaded),loaded);
        crc = crcUpdate(crc,value);
        hash.update(value);
        if (keep) {
          for (let p = 0; p < value.length;) {
            const pos = loaded % MiB;
            if (!pos) parts.push(new Uint8Array(Math.min(MiB,r.size-loaded)));
            const take = Math.min(MiB-pos,value.length-p);
            parts[parts.length-1].set(value.subarray(p,p+take),pos);
            p += take;
            loaded += take;
          }
        } else loaded += value.length;
        if (loaded-mark >= MiB || loaded === r.size) {
          mark = loaded;
          progress(loaded);
        }
        await tick();
      }
      check(loaded === r.size && ((~crc) >>> 0) === r.crc,
        T("ZIP 안 파일의 크기나 CRC가 맞지 않습니다. 원본을 다시 확인하세요."));
      const prefix = String.fromCharCode(...magic);
      check(!/^(PK(?:\x03\x04|\x05\x06|\x07\x08)|7z\xbc\xaf|Rar!|\x1f\x8b|BZh|\xfd7zXZ)/.test(prefix),
        T("중첩 압축은 지원하지 않습니다. {0}", [fallback]));
      const sum = Object.freeze({size:loaded,crc:((~crc) >>> 0).toString(16).padStart(8,'0'),sha1:hash.digest()});
      return keep ? {sum,parts} : sum;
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
  // One member: the listing rechecked before and after, every piece read afresh.
  async function stream(item,keep,{signal,onProgress} = {}) {
    live(signal);
    const handle = handles.get(item);
    check(handle,T("목록에서 파일을 다시 선택하세요."));
    const {r,source} = handle;
    check(r.size <= maxMember && r.packed <= 160*MiB,
      T("ZIP 안의 파일 하나는 최대 128MiB까지 확인합니다. {0}", [fallback]));
    await verify(handle,signal);
    live(signal);
    const out = await inflateMember(handle,reader(source,signal),keep,signal,
      loaded => onProgress?.({phase:'check',loaded,total:r.size}));
    await verify(handle,signal);
    live(signal);
    return out;
  }
  // Actual size, CRC-32 and SHA-1 of one member. No bytes are kept.
  const digest = (item,options) => stream(item,false,options);
  // Several members of one listed ZIP in file order, reading the ZIP front to back in
  // pieces of up to 1MiB instead of a few small reads per member. Each member's local
  // header, name and data descriptor are compared with the listing as they are read,
  // and the central directory once more at the end; nothing is returned before that.
  const digestAll = (items,options) => passAll(items,false,options);
  // The same single pass, keeping each member's bytes: [{sum,file}] in the order given.
  async function unpackAll(items,options) {
    const list = Array.from(items);
    const got = await passAll(list,true,options);
    return Object.freeze(got.map(({sum,parts},i) =>
      Object.freeze({sum,file:new File(parts,list[i].name,{type:'application/octet-stream'})})));
  }
  async function passAll(items,keep,{signal,onProgress} = {}) {
    live(signal);
    const list = Array.from(items,item => {
      const handle = handles.get(item);
      check(handle,T("목록에서 파일을 다시 선택하세요."));
      return handle;
    });
    if (!list.length) return Object.freeze([]);
    const {source,dir} = list[0];
    check(list.every(h => h.source === source && h.dir === dir),T("같은 ZIP의 목록에서 고르세요."));
    check(new Set(list).size === list.length,T("같은 파일을 두 번 고를 수 없습니다."));
    for (const {r} of list) check(r.size <= maxMember && r.packed <= 160*MiB,
      T("ZIP 안의 파일 하나는 최대 128MiB까지 확인합니다. {0}", [fallback]));
    const changed = T("ZIP이 변경되었습니다. 다시 선택하세요.");
    const total = list.reduce((n,h) => n+h.r.size,0);
    const read = reader(source,signal,MiB,dir.offset);
    const out = new Array(list.length);
    let done = 0;
    for (const i of list.map((_,i) => i).sort((x,y) => list[x].r.at-list[y].r.at)) {
      const handle = list[i], {r,proof} = handle;
      const head = raw(await read(r.at,proof.data-r.at));
      check(equal(head.subarray(0,30),proof.header) && equal(head.subarray(30),proof.name),changed);
      out[i] = await inflateMember(handle,read,keep,signal,
        loaded => onProgress?.({phase:'check',loaded:done+loaded,total}));
      if (proof.suffix.length) check(equal(raw(await read(proof.data+r.packed,proof.suffix.length)),proof.suffix),changed);
      done += r.size;
    }
    await verify({...list[0],proof:list[0].proof},signal);
    live(signal);
    return Object.freeze(out);
  }
  // The member's bytes after the same checks, for an engine in this window.
  async function unpack(item,options) {
    const {sum,parts} = await stream(item,true,options);
    return {sum,file:new File(parts,item.name,{type:'application/octet-stream'})};
  }
  globalThis.RetroZipSet = Object.freeze({members,digest,digestAll,unpack,unpackAll});
})();
