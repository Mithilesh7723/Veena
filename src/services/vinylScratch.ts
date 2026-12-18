// Warm phono-conditioned scratch feedback sampled from the active deck,
// with a soft velvet felt jog-wheel texture for paused/direct streams.
export function createVinylScratch(
  ctx: AudioContext,
  tap: AnalyserNode | null,
  output: AudioNode,
  duck: AudioParam
) {
  const captureLen = 16384;
  const fadeLen = 2048;
  const loopLen = captureLen - fadeLen;
  const raw = new Float32Array(captureLen);
  tap?.getFloatTimeDomainData(raw);

  let energy = 0;
  for (let i = 0; i < captureLen; i++) energy += raw[i] * raw[i];
  const rms = Math.sqrt(energy / captureLen);
  const sampled = rms > 0.004;

  const forward = ctx.createBuffer(1, loopLen, ctx.sampleRate);
  const forwardData = forward.getChannelData(0);

  if (sampled) {
    // Bounded makeup gain keeps quiet passages natural without amplifying hiss.
    const gainScale = Math.min(1.55, 0.22 / Math.max(rms, 0.035));
    for (let i = 0; i < loopLen; i++) {
      let s = raw[i] * gainScale;
      if (i < fadeLen) {
        const w = 0.5 - 0.5 * Math.cos((Math.PI * i) / fadeLen);
        const tail = raw[loopLen + i] * gainScale;
        s = w * s + (1 - w) * tail;
      }
      forwardData[i] = Math.tanh(s * 0.88);
    }
  } else {
    // Velvet brown-noise felt sweep + gentle sub-platter body (integer cycles for seamless wrap).
    const synth = new Float32Array(captureLen);
    let slow1 = 0;
    let slow2 = 0;
    const subCycles = 18;
    for (let i = 0; i < captureLen; i++) {
      const white = Math.random() * 2 - 1;
      slow1 += 0.032 * (white - slow1);
      slow2 += 0.14 * (slow1 - slow2);
      const sub = Math.sin((2 * Math.PI * subCycles * (i % loopLen)) / loopLen);
      synth[i] = slow2 * 1.85 + sub * 0.055;
    }
    for (let i = 0; i < loopLen; i++) {
      let s = synth[i];
      if (i < fadeLen) {
        const w = 0.5 - 0.5 * Math.cos((Math.PI * i) / fadeLen);
        s = w * s + (1 - w) * synth[loopLen + i];
      }
      forwardData[i] = Math.tanh(s);
    }
  }

  const reverse = ctx.createBuffer(1, loopLen, ctx.sampleRate);
  reverse.getChannelData(0).set(forwardData.slice().reverse());

  // Analog cartridge tone-shaping: warm plinth body + speed-tracked treble roll-off.
  const lowShelf = ctx.createBiquadFilter();
  lowShelf.type = 'lowshelf';
  lowShelf.frequency.value = 125;
  lowShelf.gain.value = sampled ? 2.5 : 3.5;

  const lowPass = ctx.createBiquadFilter();
  lowPass.type = 'lowpass';
  lowPass.frequency.value = sampled ? 420 : 320;
  lowPass.Q.value = 0.78;

  lowShelf.connect(lowPass);
  lowPass.connect(output);

  const voices = [forward, reverse].map((buffer) => {
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    const level = ctx.createGain();
    level.gain.value = 0;
    src.connect(level);
    level.connect(lowShelf);
    src.start();
    return { src, level, gain: level.gain };
  });

  let velocity = 0;
  let targetVelocity = 0;
  let lastSign = 0;
  let lastMoveMs = performance.now();
  let lastFrameMs = lastMoveMs;
  let stopped = false;
  let rafId = 0;

  // Start silent duck after a brief tap-flip grace so stationary holds silence music
  // cleanly, and never restore volume until stop() when the finger leaves the disc.
  let duckEngaged = false;
  const engageDuck = (immediate = false) => {
    if (stopped || duckEngaged) return;
    duckEngaged = true;
    const now = ctx.currentTime;
    duck.cancelScheduledValues(now);
    duck.setTargetAtTime(0, immediate ? now : now + 0.065, 0.015);
  };
  engageDuck(false);

  const triggerSlipmatThump = () => {
    if (stopped || ctx.state !== 'running') return;
    try {
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(64, now);
      osc.frequency.exponentialRampToValueAtTime(36, now + 0.032);
      g.gain.setValueAtTime(0.055, now);
      g.gain.exponentialRampToValueAtTime(0.0005, now + 0.038);
      osc.connect(g);
      g.connect(lowPass);
      osc.start(now);
      osc.stop(now + 0.045);
      osc.onended = () => {
        try { osc.disconnect(); } catch {}
        try { g.disconnect(); } catch {}
      };
    } catch {}
  };

  const tick = (frameMs: number) => {
    if (stopped) return;
    const dt = Math.min(48, Math.max(4, frameMs - lastFrameMs));
    lastFrameMs = frameMs;

    const idleMs = frameMs - lastMoveMs;
    if (idleMs > 36) {
      targetVelocity = 0;
      velocity *= Math.exp(-dt / 42);
    } else {
      velocity += (targetVelocity - velocity) * (1 - Math.exp(-dt / 22));
    }

    const speed = Math.min(2.0, Math.abs(velocity));
    const active = speed > 0.025;
    const now = ctx.currentTime;

    const rate = sampled
      ? 0.12 + 0.94 * Math.pow(speed, 0.85)
      : 0.42 + 0.54 * Math.pow(speed, 0.75);

    const cutoff = sampled
      ? Math.min(2600, 380 + speed * 1450)
      : Math.min(860, 280 + speed * 320);
    lowPass.frequency.setTargetAtTime(cutoff, now, 0.018);

    const strength = active ? Math.min(1, Math.pow(speed / 0.72, 0.75)) : 0;
    const maxGain = sampled ? 0.44 : 0.21;
    const fwdGain = active && velocity >= 0 ? maxGain * strength : 0;
    const revGain = active && velocity < 0 ? maxGain * strength : 0;

    voices[0].src.playbackRate.setTargetAtTime(rate, now, 0.016);
    voices[1].src.playbackRate.setTargetAtTime(rate, now, 0.016);
    voices[0].gain.setTargetAtTime(fwdGain, now, 0.012);
    voices[1].gain.setTargetAtTime(revGain, now, 0.012);

    rafId = requestAnimationFrame(tick);
  };

  rafId = requestAnimationFrame(tick);

  return {
    move(delta: number, ms: number) {
      if (stopped) return;
      if (!duckEngaged) {
        engageDuck(true);
      } else {
        // Pull duck immediately if movement began before the 65ms tap grace elapsed.
        const now = ctx.currentTime;
        duck.cancelScheduledValues(now);
        duck.setTargetAtTime(0, now, 0.012);
      }
      const dt = Math.min(60, Math.max(6, Number.isFinite(ms) ? ms : 16));
      const rawVel = Math.max(-2.4, Math.min(2.4, (delta * 1000) / (2 * Math.PI * dt)));
      const nextSign = rawVel > 0.18 ? 1 : rawVel < -0.18 ? -1 : 0;
      if (lastSign !== 0 && nextSign !== 0 && nextSign !== lastSign) {
        velocity *= 0.25;
        triggerSlipmatThump();
      }
      if (nextSign !== 0) lastSign = nextSign;
      targetVelocity = rawVel;
      lastMoveMs = performance.now();
    },
    stop() {
      if (stopped) return;
      stopped = true;
      cancelAnimationFrame(rafId);

      const now = ctx.currentTime;
      duck.cancelScheduledValues(now);
      duck.setTargetAtTime(1, now, 0.042);

      let remaining = voices.length;
      for (const { src, level, gain } of voices) {
        gain.cancelScheduledValues(now);
        gain.setTargetAtTime(0, now, 0.012);
        src.onended = () => {
          try { src.disconnect(); } catch {}
          try { level.disconnect(); } catch {}
          remaining -= 1;
          if (remaining <= 0) {
            try { lowShelf.disconnect(); } catch {}
            try { lowPass.disconnect(); } catch {}
          }
        };
        src.stop(now + 0.065);
      }
    },
  };
}
