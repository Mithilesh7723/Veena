// Continuous value and slope at the knee, with headroom for the final mixer.
function softPeak(x) {
  const level = Math.abs(x);
  return level <= .78 ? x : Math.sign(x) * (.78 + .18 * Math.tanh((level - .78) / .18));
}

function designBiquad(type, freq, q, gainDb, sr) {
  const safeFreq = Math.min(sr * 0.44, Math.max(20, freq));
  const w0 = (2 * Math.PI * safeFreq) / sr;
  const cosw = Math.cos(w0);
  const sinw = Math.sin(w0);
  const A = Math.pow(10, gainDb / 40);
  const alpha = sinw / (2 * q);
  let b0, b1, b2, a0, a1, a2;

  if (type === 'peaking') {
    b0 = 1 + alpha * A;
    b1 = -2 * cosw;
    b2 = 1 - alpha * A;
    a0 = 1 + alpha / A;
    a1 = -2 * cosw;
    a2 = 1 - alpha / A;
  } else if (type === 'lowshelf') {
    const sq = 2 * Math.sqrt(A) * alpha;
    b0 = A * ((A + 1) - (A - 1) * cosw + sq);
    b1 = 2 * A * ((A - 1) - (A + 1) * cosw);
    b2 = A * ((A + 1) - (A - 1) * cosw - sq);
    a0 = (A + 1) + (A - 1) * cosw + sq;
    a1 = -2 * ((A - 1) + (A + 1) * cosw);
    a2 = (A + 1) + (A - 1) * cosw - sq;
  } else {
    const sq = 2 * Math.sqrt(A) * alpha;
    b0 = A * ((A + 1) + (A - 1) * cosw + sq);
    b1 = -2 * A * ((A - 1) + (A + 1) * cosw);
    b2 = A * ((A + 1) + (A - 1) * cosw - sq);
    a0 = (A + 1) - (A - 1) * cosw + sq;
    a1 = 2 * ((A - 1) - (A + 1) * cosw);
    a2 = (A + 1) - (A - 1) * cosw - sq;
  }

  return {
    b0: b0 / a0,
    b1: b1 / a0,
    b2: b2 / a0,
    a1: a1 / a0,
    a2: a2 / a0,
    z1: 0,
    z2: 0,
  };
}

class KaraokeDspProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.retired=false;
    this.port.onmessage=({data})=>{if(data==='retire')this.retired=true;};
    const sr = typeof sampleRate === 'number' && sampleRate > 0 ? sampleRate : 44100;

    // Mid vocal suppression + medium-low warmth + upper air
    this.midFilters = [
      designBiquad('lowshelf', 145, 0.75, -1.6, sr),
      designBiquad('peaking', 510, 0.96, -16.5, sr),
      designBiquad('peaking', 1400, 0.65, -24.0, sr),
      designBiquad('peaking', 3150, 0.95, -14.0, sr),
      designBiquad('highshelf', 6500, 0.75, 2.6, sr),
    ];

    // Side instrument clarity: warm low-mid + stereo presence + crisp air
    this.sideFilters = [
      designBiquad('lowshelf', 155, 0.707, -0.5, sr),
      designBiquad('peaking', 1800, 0.65, 1.5, sr),
      designBiquad('highshelf', 6200, 0.707, 2.0, sr),
    ];

    this.centerBlend = .055;
    this.blendSamples = sr * .22;
    this.midEnv = 0.05;
    this.sideEnv = 0.02;
    this.envAlpha = 1 - Math.exp(-1 / (sr * 0.14));
  }

  process(inputs, outputs) {
    if(this.retired)return false;
    const input = inputs[0];
    const output = outputs[0];
    if (!input || !input.length || !output || output.length < 2) return true;

    const srcL = input[0];
    const srcR = input.length > 1 ? input[1] : input[0];
    const dstL = output[0];
    const dstR = output[1];
    const len = srcL.length;

    const mChain = this.midFilters;
    const sChain = this.sideFilters;
    const alpha = this.envAlpha;
    let mEnv = this.midEnv;
    let sEnv = this.sideEnv;

    // Estimate stereo width once per render block. Keep a quiet, stable center
    // bed so percussion and melody do not disappear with every stereo accent.
    const width = Math.sqrt((sEnv + 1e-9) / (mEnv + 1e-9));
    const targetCenter = .045 + .115 / (1 + (width / .065) ** 2);
    const centerStep = (targetCenter - this.centerBlend) * (1 - Math.exp(-len / this.blendSamples)) / len;

    for (let i = 0; i < len; i++) {
      const l = srcL[i];
      const r = srcR[i];

      const mid = 0.5 * (l + r);
      const side = 0.5 * (l - r);

      mEnv += alpha * (mid * mid - mEnv);
      sEnv += alpha * (side * side - sEnv);

      let mWet = mid;
      for (let c = 0; c < mChain.length; c++) {
        const f = mChain[c];
        const y = f.b0 * mWet + f.z1;
        f.z1 = f.b1 * mWet - f.a1 * y + f.z2;
        f.z2 = f.b2 * mWet - f.a2 * y;
        mWet = y;
      }

      let sWet = side;
      for (let c = 0; c < sChain.length; c++) {
        const f = sChain[c];
        const y = f.b0 * sWet + f.z1;
        f.z1 = f.b1 * sWet - f.a1 * y + f.z2;
        f.z2 = f.b2 * sWet - f.a2 * y;
        sWet = y;
      }

      this.centerBlend += centerStep;
      mWet += this.centerBlend * (mid - mWet);

      const wetL = 0.83 * (mWet + sWet);
      const wetR = 0.83 * (mWet - sWet);
      dstL[i] = softPeak(wetL);
      dstR[i] = softPeak(wetR);
    }

    this.midEnv = mEnv;
    this.sideEnv = sEnv;
    return true;
  }
}

registerProcessor('karaoke-dsp-processor', KaraokeDspProcessor);
