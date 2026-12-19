import groove from '../assets/groove.wav?inline';

// Bundled mono PCM16, 48 kHz. Prepare both directions before the first drag.
export function prepareGroove(ctx: AudioContext) {
  const bytes = Uint8Array.from(atob(groove.split(',')[1]), ch => ch.charCodeAt(0));
  const pcm = new DataView(bytes.buffer, 44);
  const frames = pcm.byteLength / 2;
  return [false, true].map(reverse => {
    const buffer = ctx.createBuffer(1, frames, 48000);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < frames; i++) {
      data[reverse ? frames - i - 1 : i] = pcm.getInt16(i * 2, true) / 32768;
    }
    return buffer;
  });
}

export function createVinylScratch(ctx: AudioContext, output: AudioNode, buffers: AudioBuffer[], duck: AudioParam, music: AudioContext) {
  const voices = buffers.map(buffer => {
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    const level = ctx.createGain();
    level.gain.value = 0;
    src.connect(level).connect(output);
    src.onended = () => { src.disconnect(); level.disconnect(); };
    src.start();
    return { src, gain: level.gain };
  });
  let stopped = false;
  let moving = false;
  return {
    move(delta: number, ms: number) {
      if (stopped || !delta) return;
      if (!moving) {
        moving = true;
        duck.cancelScheduledValues(music.currentTime);
        duck.setTargetAtTime(0, music.currentTime, .009);
      }
      const speed = Math.min(1, Math.abs(delta) * 1000 / (Math.max(6, Math.min(42, ms)) * 8));
      const now = ctx.currentTime;
      voices.forEach(({ src, gain }, i) => {
        const active = i === (delta < 0 ? 1 : 0);
        src.playbackRate.setTargetAtTime((.52 + 1.04 * Math.sqrt(speed)) * (i ? .87 : 1), now, .009);
        gain.cancelScheduledValues(now);
        gain.setTargetAtTime(active ? .055 + .13 * Math.sqrt(speed) : 0, now, .004);
        // Fade on the audio clock even if UI frames stall or the finger stops.
        gain.setTargetAtTime(0, now + .046, .014);
      });
    },
    stop() {
      if (stopped) return;
      stopped = true;
      if (moving) {
        duck.cancelScheduledValues(music.currentTime);
        duck.setTargetAtTime(1, music.currentTime, .035);
      }
      const now = ctx.currentTime;
      for (const { src, gain } of voices) {
        gain.cancelScheduledValues(now);
        gain.setTargetAtTime(0, now, .006);
        src.stop(now + .04);
      }
    },
  };
}
