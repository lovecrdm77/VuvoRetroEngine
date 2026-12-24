(() => {
  'use strict';
  // One canvas per player. The UI sizes its box. object-fit handles rotation.
  function video(canvas) {
    const ctx = canvas.getContext('2d',{alpha:false});
    const surface = document.createElement('canvas');
    const pixels = surface.getContext('2d',{alpha:false});
    if (!ctx || !pixels) throw new Error(T("화면을 준비할 수 없습니다."));
    canvas.style.objectFit = 'contain';
    let mode = 'pixel', last, blend = false, prev = null, mixed = null, shape = 0;
    // A console's pixels are not square, and some games change how many there are: the picture then
    // carries the shape it had on the TV (console.css .fit). Without one, its own size decides.
    const canFit = !!globalThis.CSS?.supports?.('width','1cqw');
    function fit(aspect) {
      if (!canFit || aspect === shape) return;
      shape = aspect;
      const box = canvas.parentElement;
      box?.classList.toggle('fit',!!shape);
      box?.style.setProperty('--picture-shape',String(shape || 1));
      canvas.style.objectFit = shape ? 'fill' : 'contain';
      canvas.width = 0;  // the frame ratio below is set again
    }
    // Handheld games draw shadows and see-through things by showing them every other frame and
    // letting the slow handheld screen mix the two; a phone shows that as flashing. Blending each
    // frame with the one before gives the steady half-shade the game meant (2026-12-18).
    function mix(rgba,w,h) {
      const n = w*h;
      if (rgba.byteOffset % 4 || rgba.length < n*4) return rgba;
      const cur = new Uint32Array(rgba.buffer,rgba.byteOffset,n);
      if (!prev || prev.length !== n) {
        prev = cur.slice();
        return rgba;
      }
      if (!mixed || mixed.length !== n) mixed = new Uint32Array(n);
      for (let i = 0; i < n; i++) {
        const c = cur[i], p = prev[i];
        mixed[i] = (((c & 0xfefefefe) >>> 1) + ((p & 0xfefefefe) >>> 1)) | 0xff000000;
        prev[i] = c;
      }
      return new Uint8ClampedArray(mixed.buffer,0,n*4);
    }
    function draw(frame) {
      const {width:w,height:h} = frame;
      const rgba = blend ? mix(frame.rgba,w,h) : frame.rgba;
      const image = new ImageData(rgba,w,h);
      const crt = mode === 'crt';
      const scale = crt ? 2 : 1;
      fit(frame.aspect > 0 ? Math.round(frame.aspect*1000)/1000 : 0);
      if (canvas.width !== w*scale || canvas.height !== h*scale) {
        canvas.parentElement?.style.setProperty('--frame-ratio',String(shape ? 1/shape : h/w));
        canvas.width = w*scale;
        canvas.height = h*scale;
      }
      if (!crt) ctx.putImageData(image,0,0);
      else {
        if (surface.width !== w || surface.height !== h) {
          surface.width = w;
          surface.height = h;
        }
        pixels.putImageData(image,0,0);
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(surface,0,0,w*2,h*2);
        ctx.fillStyle = 'rgba(0,0,0,0.28)';
        for (let y = 1; y < h*2; y += 2) ctx.fillRect(0,y,w*2,1);
      }
      last = {width:w,height:h,aspect:frame.aspect,rgba:blend ? rgba.slice() : rgba};
    }
    function effect(value) {
      if (!['pixel','smooth','crt'].includes(value)) throw new Error(T("화면 효과 오류"));
      mode = value;
      canvas.style.imageRendering = mode === 'smooth' ? 'auto' : 'pixelated';
      if (last) draw(last);
    }
    effect(mode);
    return {draw,effect,blend(on) { blend = !!on; prev = null; },clear() {
      last = null;
      prev = null;
      ctx.clearRect(0,0,canvas.width,canvas.height);
    }};
  }

  // No AudioContext before an explicit gesture. Input rates may exceed the
  // browser AudioBuffer limit. Only allocate at the actual device rate.
  function audio(warn) {
    let ctx, muted = false, next = 0, rate = 0, phase = 0, left = 0, right = 0;
    // In the VuvoRetro Engine app the sound goes to an Android AudioTrack (NativeAudio.java): a
    // WebView only offers a 3 ms device buffer (breaks up on a busy phone) or 170 ms (late).
    const app = globalThis.VuvoRetroEngine;
    let native = false, port = null, portWait = null, quick = false;
    try { native = !!app?.audioNative?.(); } catch {}
    function nativePort() {
      portWait ??= new Promise(resolve => {
        const take = e => {
          if (e.data !== 'vuvo-audio-port' || !e.ports?.[0]) return;
          removeEventListener('message',take);
          port = e.ports[0];
          resolve(port);
        };
        addEventListener('message',take);
        app.audioPort();
      });
      return portWait;
    }
    let ticket = 0;
    function start() {
      if (native && !ticket) {
        nativePort();
        ticket = app.audioBegin(muted,quick);
      }
    }
    function mode() { if (ticket) app.audioMode(ticket,muted,quick); }
    function nativeSend(op,hz,pcm) {
      if (!ticket) return;
      if (!port) return;
      const n = pcm ? pcm.length : 0, buf = new ArrayBuffer(12+n*2), head = new Int32Array(buf,0,3);
      head[2] = ticket; head[0] = op; head[1] = Math.round(hz || 0);
      if (n) new Int16Array(buf,12,n).set(pcm);
      port.postMessage(buf,[buf]);
    }
    // Lead time grows when the queue runs dry (slow phones, WebView frame hiccups)
    // so one late frame no longer cuts the music, and creeps back down after quiet stretches.
    // Rate control: the screen paces the game (a 59.8 Hz phone runs a 60.1 Hz game 0.5% slow),
    // so the resampler stretches or squeezes by up to 2% to keep the queue at the lead instead
    // of running dry (gap) or piling up (delay).
    const MIN_LEAD = 0.05, MAX_LEAD = 0.16;
    let lead = MIN_LEAD, dryAt = 0, drift = 0;
    const sources = new Set();
    function stop() {
      if (ticket) { const old = ticket; ticket = 0; app.audioEnd(old); }
      for (const node of sources) {
        node.onended = null;
        node.stop();
        node.disconnect();
      }
      sources.clear();
      next = rate = phase = drift = 0;
    }
    function close() {
      stop();

      const old = ctx;
      ctx = null;
      if (old && old.state !== 'closed') old.close().catch(() => {});
    }
    async function unlock() {
      // The engine app's WebView plays sound without a tap (VuvoRetroEngine bridge present);
      // a browser page waits for the player's first tap instead.
      if (muted || (navigator.userActivation?.isActive === false && !globalThis.VuvoRetroEngine)) return false;
      if (native) {
        await nativePort();
        mode();
        return !muted;
      }
      try {
        const Audio = globalThis.AudioContext || globalThis.webkitAudioContext;
        // Phones without a low-latency path add 170 ms for 'interactive'; the smallest hint asks for
        // the device's fast path (A31: 2.7 ms). The lead above absorbs page hiccups instead.
        const current = ctx ||= new Audio({latencyHint:0.001});
        if (current.state !== 'running') await current.resume();
        return ctx === current && current.state === 'running' && !muted;
      } catch {
        warn(T("소리를 시작하지 못했습니다. 소리 버튼을 다시 눌러 주세요."));
        return false;
      }
    }
    function play({pcm,hz}) {
      if (native) {
        if (arguments[0].fed) return;  // SNES: the app already played this frame's sound
        const n = pcm.length/2;
        if (muted || !port || !n || !Number.isFinite(hz) || hz <= 0 || n/hz > 0.15 || !Number.isInteger(n)) return;
        nativeSend(1,hz,pcm);
        return;
      }
      if (quick) hz *= 2;
      if (muted || !ctx || ctx.state !== 'running' || !pcm.length) return;
      const n = pcm.length/2;
      if (!Number.isFinite(hz) || hz <= 0 || n/hz > 0.15 || !Number.isInteger(n)) return;
      // Far ahead (the game ran fast for a moment): drop this short chunk only,
      // instead of stopping everything already queued.
      const now = ctx.currentTime;
      if (sources.size >= 48 || next > now+lead+0.1) {
        phase = 0; left = pcm[pcm.length-2]; right = pcm[pcm.length-1];
        return;
      }
      if (rate !== hz) {
        rate = hz;
        phase = 0;
        left = pcm[0];
        right = pcm[1];
      }
      // Interpolate across frame boundaries and retain fractional position.
      if (next > now) {
        const error = Math.max(-1,Math.min(1,(next-now-lead)/lead));
        drift += (error-drift)*0.05;
      }
      if (lead > MIN_LEAD && now-dryAt > 8) { lead = Math.max(MIN_LEAD,lead-0.01); dryAt = now; }
      const step = hz/ctx.sampleRate*(1+0.02*drift);
      const count = Math.max(0,Math.ceil((n-phase)/step));
      if (count) {
        const buffer = ctx.createBuffer(2,count,ctx.sampleRate);
        const l = buffer.getChannelData(0), r = buffer.getChannelData(1);
        for (let j = 0; j < count; j++) {
          const x = phase+j*step, k = Math.min(n-1,Math.floor(x)), f = x-k;
          l[j] = ((k ? pcm[2*k-2] : left)*(1-f)+pcm[2*k]*f)/32768;
          r[j] = ((k ? pcm[2*k-1] : right)*(1-f)+pcm[2*k+1]*f)/32768;
        }
        const node = ctx.createBufferSource();
        node.buffer = buffer;
        node.connect(ctx.destination);
        node.onended = () => { sources.delete(node); node.disconnect(); };
        if (next <= now+0.005) {
          if (next) { lead = Math.min(MAX_LEAD,lead+0.02); dryAt = now; }
          next = now+lead;
          drift = 0;
        }
        node.start(next);
        sources.add(node);
        next += buffer.duration;
      }
      phase = Math.max(0,phase+count*step-n);
      left = pcm[pcm.length-2];
      right = pcm[pcm.length-1];
    }
    // Twice the sound in the same time (fast forward): played twice as fast.
    return {unlock,start,stop,close,fast(on) { quick = !!on; mode(); },mute(value) { muted = !!value; if (native) mode(); else if (muted) stop(); },
      push(frame) {
        try { play(frame); }
        catch { close(); warn(T("소리 재생 오류입니다. 화면만 계속 재생합니다.")); }
      }};
  }
  globalThis.RetroOutput = Object.freeze({video,audio});
})();
