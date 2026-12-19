// Follow the render clock. Media timestamps are noisy observations, not seek requests.
class KaraokeStemMixerProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.segments = []; // Sorted non-overlapping { startSample, endSample, left, right }
    this.headSample = 0;
    this.adjustment = 0;
    this.syncedOnce = false;
    this.playing = false;
    this.aiEnabled = false;
    this.aiWet = 0;
    this.lastReportedAi = false;
    this.buffering = true;
    this.trackEnd = 0;
    this.lastSegmentIdx = 0;
    this.rate = 1; this.correction = 0; this.filteredDrift = 0;

    this.port.onmessage = (event) => {
      const msg = event.data;
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'reset') {
        // Keep the last samples just long enough to crossfade back to live audio.
        if (!msg.aiEnabled && this.aiWet > 0 && this.playing) {
          this.releasing = true;
          return;
        }
        this.releasing = false;
        this.segments = [];
        this.buffering = true;
        this.trackEnd = 0;
        this.lastSegmentIdx = 0;
        this.syncedOnce = false;
        this.rate = 1; this.correction = 0; this.filteredDrift = 0;
        this.aiEnabled = !!msg.aiEnabled;
        if (!this.aiEnabled) this.aiWet = 0;
        this.reportAiState(false);
        return;
      }
      if (msg.type === 'mode') {
        if (this.releasing) { this.segments = []; this.aiWet = 0; this.releasing = false; }
        this.trackEnd = msg.trackEnd || 0;
        this.buffering = true;
        this.aiEnabled = !!msg.aiEnabled;
        return;
      }
      if (msg.type === 'sync') {
        const nextPlaying = !!msg.playing;
        const isSeek = !!msg.seek;
        const targetSample = Number(msg.sampleOffset) || 0;
        const sr = typeof sampleRate === 'number' && sampleRate > 0 ? sampleRate : 44100;
        const drift = targetSample - this.headSample;

        this.rate = Math.max(.5, Math.min(2, Number(msg.rate) || 1));
        if (!this.syncedOnce || isSeek || (!this.playing && nextPlaying)) {
          this.headSample = targetSample;
          if (isSeek) this.buffering = true;
          this.syncedOnce = true;
          this.filteredDrift = this.correction = this.adjustment = 0;
          this.aiWet = 0;
        } else if (nextPlaying) {
          // Ignore jitter and approach sustained drift without dropping a block.
          this.filteredDrift += .25 * (drift / sr - this.filteredDrift);
          const error = this.filteredDrift;
          this.correction = Math.sign(error) * Math.min(.006, Math.max(0, Math.abs(error) - .025) * .08);
        }

        this.playing = nextPlaying;
        this.pruneBehind(sr);
        if (!nextPlaying && this.aiEnabled && this.trackEnd) this.reportAiState(this.hasRunway());
        return;
      }
      if (msg.type === 'chunk') {
        const startSample = msg.startSample | 0;
        const left = msg.left instanceof Float32Array ? msg.left : new Float32Array(msg.left);
        const right = msg.right instanceof Float32Array ? msg.right : new Float32Array(msg.right);
        const endSample = msg.coreEnd ?? startSample + left.length;
        const filtered = [];
        for (let i = 0; i < this.segments.length; i++) {
          const seg = this.segments[i];
          if (seg.endSample <= startSample || seg.startSample >= endSample) {
            filtered.push(seg);
          }
        }
        filtered.push({ startSample, endSample, left, right });
        filtered.sort((a, b) => a.startSample - b.startSample);
        this.segments = filtered;
        this.lastSegmentIdx = 0;
        const sr = typeof sampleRate === 'number' && sampleRate > 0 ? sampleRate : 44100;
        this.pruneBehind(sr);
        if (!this.playing && this.aiEnabled && this.trackEnd) this.reportAiState(this.hasRunway());
      }
    };
  }

  pruneBehind(sr = 44100) {
    const keepAfter = Math.max(0, this.headSample - sr * 18);
    if (this.segments.length && this.segments[0].endSample < keepAfter) {
      this.segments = this.segments.filter((s) => {
        if (s.endSample >= keepAfter) return true;
        this.port.postMessage({ type: 'evicted', startSample: s.startSample });
        return false;
      });
      this.lastSegmentIdx = 0;
    }
  }

  reportAiState(usingAi) {
    if (usingAi !== this.lastReportedAi) {
      this.lastReportedAi = usingAi;
      this.port.postMessage({ type: 'state', usingAi });
    }
  }

  findSegmentFor(samplePos) {
    const segs = this.segments;
    if (!segs.length) return null;
    if (this.lastSegmentIdx < segs.length) {
      const cur = segs[this.lastSegmentIdx];
      if (samplePos >= cur.startSample && samplePos < cur.endSample) return cur;
    }
    for (let i = 0; i < segs.length; i++) {
      const seg = segs[i];
      if (samplePos >= seg.startSample && samplePos < seg.endSample) {
        this.lastSegmentIdx = i;
        return seg;
      }
    }
    return null;
  }

  // Never engage on the tail of a single window. Require continuous audio ahead,
  // or the final section of the recording. Re-arm only after a genuine underrun.
  hasRunway() {
    if (!this.trackEnd) return true;
    if (this.headSample >= this.trackEnd) return false;
    let end = Math.floor(this.headSample);
    for (const seg of this.segments) {
      if (seg.startSample > end) break;
      end = Math.max(end, seg.endSample);
      if (end >= this.trackEnd || end - this.headSample >= 3 * sampleRate * this.rate) return true;
    }
    return false;
  }

  process(inputs, outputs) {
    const input = inputs[0];
    const output = outputs[0];
    if (!input || !input.length || !output || output.length < 2) return true;

    const srcL = input[0];
    const srcR = input.length > 1 ? input[1] : input[0];
    const dstL = output[0];
    const dstR = output[1];
    const len = srcL.length;

    if (this.buffering && this.aiEnabled && this.playing && this.hasRunway()) this.buffering = false;
    const wantAi = this.aiEnabled && this.playing && !this.buffering && this.segments.length > 0;
    let activeSamples = 0;
    const step = 1 / (sampleRate * .035);
    for (let i = 0; i < len; i++) {
      const pos = Math.floor(this.headSample);
      const frac = this.headSample - pos;
      const seg = wantAi ? this.findSegmentFor(pos) : null;
      let l = srcL[i], r = srcR[i];
      if (seg) {
        const idx = pos - seg.startSample;
        const j = Math.min(idx + 1, seg.left.length - 1);
        let aiL = seg.left[idx] + frac * (seg.left[j] - seg.left[idx]);
        let aiR = seg.right[idx] + frac * (seg.right[j] - seg.right[idx]);
        const prev = this.segments[this.lastSegmentIdx - 1];
        // Adjacent estimates share 40ms of source samples. Blend them in phase.
        if (prev && prev.endSample === seg.startSample) {
          const overlap = prev.left.length - (prev.endSample - prev.startSample);
          if (idx < overlap) {
            const p = pos - prev.startSample;
            const w = (idx + frac) / overlap;
            const q = Math.min(p + 1, prev.left.length - 1);
            const l0 = prev.left[p] + frac * (prev.left[q] - prev.left[p]);
            const r0 = prev.right[p] + frac * (prev.right[q] - prev.right[p]);
            aiL = l0 + w * (aiL - l0);
            aiR = r0 + w * (aiR - r0);
          }
        }
        // Fade into the live DSP bed before an underrun, never into raw vocals.
        const next = this.segments[this.lastSegmentIdx + 1];
        const ceiling = next && next.startSample === seg.endSample ? 1 : (seg.endSample - pos) * step;
        this.aiWet = this.releasing ? Math.max(0, this.aiWet - step) : Math.min(1, ceiling, this.aiWet + step);
        l += (aiL - l) * this.aiWet;
        r += (aiR - r) * this.aiWet;
        activeSamples++;
      } else {
        this.aiWet = 0;
        if (wantAi) this.buffering = true;
      }
      if (this.releasing && !this.aiWet) {
        this.releasing = false;
        this.aiEnabled = false;
        this.segments = [];
        this.syncedOnce = false;
        this.reportAiState(false);
      }
      dstL[i] = l;
      dstR[i] = r;
      if (this.playing) {
        this.adjustment += .00025 * (this.correction - this.adjustment);
        this.headSample += this.rate + this.adjustment;
      }
    }

    const usingAi = activeSamples > (len >> 1);
    if (this.playing) this.reportAiState(usingAi);
    return true;
  }
}

registerProcessor('karaoke-stem-mixer', KaraokeStemMixerProcessor);
