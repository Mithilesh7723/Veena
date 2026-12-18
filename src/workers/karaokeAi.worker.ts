import * as ort from 'onnxruntime-web/wasm';
// Open-Unmix UMX-HQ stereo magnitude estimation and overlap-add reconstruction.
let session: ort.InferenceSession | null = null;
let initPromise: Promise<void> | null = null;

async function ensureSession(modelBytes: ArrayBuffer) {
  if (session) return;
  if (initPromise) return initPromise;
  initPromise = (async () => {
    ort.env.wasm.wasmPaths = new URL('/ort/', self.location.origin).href;
    ort.env.wasm.simd = true;
    ort.env.wasm.numThreads = 1;

    session = await ort.InferenceSession.create(new Uint8Array(modelBytes), {
      executionProviders: ['wasm'],
      graphOptimizationLevel: 'all',
    });
  })();
  try {
    await initPromise;
  } catch (err) {
    initPromise = null;
    throw err;
  }
}

function softPeak(sample: number) {
  if (!Number.isFinite(sample)) return 0;
  const level = Math.abs(sample);
  return level <= 0.78 ? sample : Math.sign(sample) * (0.78 + 0.18 * Math.tanh((level - 0.78) / 0.18));
}
const N_FFT = 4096,
  HOP = 1024,
  PAD = N_FFT >> 1,
  NUM_BINS = (N_FFT >> 1) + 1,
  hann = new Float32Array(N_FFT);
for (let e = 0; e < N_FFT; e++) hann[e] = 0.5 * (1 - Math.cos(2 * Math.PI * e / N_FFT));
const bitRev = new Uint16Array(N_FFT),
  logN = Math.log2(N_FFT) | 0;
for (let e = 0; e < N_FFT; e++) {
  let t = e,
    r = 0;
  for (let n = 0; n < logN; n++) r = r << 1 | t & 1, t >>= 1;
  bitRev[e] = r;
}
const cosTable = new Float32Array(N_FFT >> 1),
  sinTable = new Float32Array(N_FFT >> 1);
for (let e = 0; e < N_FFT >> 1; e++) {
  const t = -2 * Math.PI * e / N_FFT;
  cosTable[e] = Math.cos(t), sinTable[e] = Math.sin(t);
}
const realScratch = new Float32Array(N_FFT),
  imagScratch = new Float32Array(N_FFT);
function fftInPlace(real: Float32Array, imag: Float32Array) {
  for (let r = 0; r < N_FFT; r++) {
    const n = bitRev[r];
    if (r < n) {
      const a = real[r];
      real[r] = real[n], real[n] = a;
      const i = imag[r];
      imag[r] = imag[n], imag[n] = i;
    }
  }
  for (let r = 2; r <= N_FFT; r <<= 1) {
    const n = r >> 1,
      a = N_FFT / r;
    for (let i = 0; i < N_FFT; i += r) {
      let l = 0;
      for (let o = 0; o < n; o++) {
        const s = i + o,
          f = s + n,
          u = cosTable[l],
          c = sinTable[l],
          p = u * real[f] - c * imag[f],
          h = u * imag[f] + c * real[f];
        real[f] = real[s] - p, imag[f] = imag[s] - h, real[s] += p, imag[s] += h, l += a;
      }
    }
  }
}
function ifftInPlace(real: Float32Array, imag: Float32Array) {
  for (let n = 0; n < N_FFT; n++) imag[n] = -imag[n];
  fftInPlace(real, imag);
  const r = 1 / N_FFT;
  for (let n = 0; n < N_FFT; n++) real[n] *= r, imag[n] = -imag[n] * r;
}
function reflectPadSignal(src: Float32Array, out: Float32Array) {
  const r = src.length;
  out.set(src, PAD);
  for (let n = 0; n < PAD; n++) {
    const a = Math.min(r - 1, Math.abs(PAD - n));
    out[n] = src[a];
    const i = r - 2 - n,
      l = i >= 0 ? i : Math.min(r - 1, Math.abs(i));
    out[PAD + r + n] = src[l];
  }
}
function separateChunk(left: Float32Array, right: Float32Array, trimStart: number, trimLength: number) {
  if (!session) throw new Error("AI session not initialized");
  const paddedLength = left.length + PAD * 2,
    paddedL = new Float32Array(paddedLength),
    paddedR = new Float32Array(paddedLength);
  reflectPadSignal(left, paddedL), reflectPadSignal(right, paddedR);
  const frames = 1 + Math.floor((paddedLength - N_FFT) / HOP),
    magnitude = new Float32Array(2 * NUM_BINS * frames),
    leftReal = new Float32Array(NUM_BINS * frames),
    leftImag = new Float32Array(NUM_BINS * frames),
    rightReal = new Float32Array(NUM_BINS * frames),
    rightImag = new Float32Array(NUM_BINS * frames);
  for (let y = 0; y < frames; y++) {
    const C = y * HOP;
    for (let v = 0; v < N_FFT; v++) realScratch[v] = paddedL[C + v] * hann[v], imagScratch[v] = 0;
    fftInPlace(realScratch, imagScratch);
    for (let v = 0; v < NUM_BINS; v++) {
      const A = v * frames + y,
        g = realScratch[v],
        k = imagScratch[v];
      leftReal[A] = g, leftImag[A] = k, magnitude[A] = Math.hypot(g, k);
    }
    for (let v = 0; v < N_FFT; v++) realScratch[v] = paddedR[C + v] * hann[v], imagScratch[v] = 0;
    fftInPlace(realScratch, imagScratch);
    const N = NUM_BINS * frames;
    for (let v = 0; v < NUM_BINS; v++) {
      const A = v * frames + y,
        g = realScratch[v],
        k = imagScratch[v];
      rightReal[A] = g, rightImag[A] = k, magnitude[N + A] = Math.hypot(g, k);
    }
  }
  const inputName = session.inputNames[0] || "magnitude",
    outputName = session.outputNames[0] || "vocals_magnitude",
    inputTensor = new ort.Tensor("float32", magnitude, [1, 2, NUM_BINS, frames]),
    started = performance.now();
  return session.run({
    [inputName]: inputTensor
  }).then(y => {
    const inferMs = performance.now() - started,
      prediction = y[outputName],
      vocals = prediction.data as Float32Array;
    inputTensor.dispose();
    const stride = NUM_BINS * frames,
      previousMask = new Float32Array(NUM_BINS),
      previousMid = new Float32Array(NUM_BINS).fill(1),
      previousSide = new Float32Array(NUM_BINS).fill(1),
      midGain = new Float32Array(NUM_BINS),
      sideGain = new Float32Array(NUM_BINS),
      vocalMask = new Float32Array(NUM_BINS);
    for (let L = 0; L < frames; L++) {
      for (let E = 0; E < NUM_BINS; E++) {
        const d = E * 44100 / N_FFT,
          b = E * frames + L,
          J = leftReal[b],
          H = leftImag[b],
          re = rightReal[b],
          S = rightImag[b],
          F = magnitude[b] + 1e-8,
          ne = magnitude[stride + b] + 1e-8,
          ae = Math.min(1, Math.max(0, vocals[b] / F)),
          ge = Math.min(1, Math.max(0, vocals[stride + b] / ne)),
          Pe = 0.6 * Math.max(ae, ge) + 0.2 * (ae + ge),
          j = Math.max(Pe, previousMask[E] * 0.79);
        previousMask[E] = j, vocalMask[E] = j;
        const K = (J * re + H * S) / (F * ne),
          oe = Math.abs(F - ne) / (F + ne),
          P = K > 0 ? K : 0,
          $ = P * P * Math.max(0, 1 - oe * 1.25),
          z = d <= 120 ? 1 : d >= 190 ? 0 : 0.5 * (1 + Math.cos(Math.PI * ((d - 120) / 70))),
          $e = d < 140 ? 0 : d < 210 ? (d - 140) / 70 : d <= 5600 ? 1 : d <= 8800 ? 1 - 0.6 * ((d - 5600) / 3200) : 0.25,
          Ve = Math.min(1, Math.max(0, (j - 0.05) * 3.1)),
          rt = Math.min(1, (j * 2.2 * (0.25 + 0.75 * P) + Ve * $ * 0.78) * $e * (1 - z)),
          He = Math.max(0.03, 1 - Math.pow(rt, 0.85) * 0.96),
          _e = previousMid[E],
          nt = He < _e ? 0.66 : 0.13,
          be = _e + nt * (He - _e);
        previousMid[E] = be, midGain[E] = d < 120 ? 1 : Math.max(z * 0.95, be);
        const ve = Math.max(0.26, 1 - Math.max(0, j - 0.3) * 1.1 * $e * (1 - z) * Math.max(0, P * Math.max(0, 1 - oe))),
          Jt = previousSide[E],
          zn = ve < Jt ? 0.45 : 0.2,
          dn = Jt + zn * (ve - Jt);
        previousSide[E] = dn, sideGain[E] = dn;
      }
      for (let E = 0; E < NUM_BINS; E++) {
        const d = E * 44100 / N_FFT,
          b = E * frames + L,
          J = leftReal[b],
          H = leftImag[b],
          re = rightReal[b],
          S = rightImag[b],
          F = magnitude[b] + 1e-8,
          ne = magnitude[stride + b] + 1e-8,
          ae = (J * re + H * S) / (F * ne),
          ge = ae > 0 ? ae : 0,
          Pe = E > 0 ? E - 1 : 0,
          j = E + 1 < NUM_BINS ? E + 1 : NUM_BINS - 1,
          K = 0.2 * midGain[Pe] + 0.6 * midGain[E] + 0.2 * midGain[j],
          oe = 0.2 * sideGain[Pe] + 0.6 * sideGain[E] + 0.2 * sideGain[j],
          P = d >= 105 && d <= 190 ? 1 + 0.12 * Math.sin(Math.PI * ((d - 105) / 85)) : 1,
          $ = d >= 350 && d <= 5e3 ? 1.12 : 1.02,
          $e = 1 + 0.24 * (d > 4600 ? Math.min(1, (d - 4600) / 5500) : 0),
          Ve = d > 5200 ? 1 + 0.32 * Math.min(1, (d - 5200) / 4800) * Math.max(0.25, 1 - ge * vocalMask[E] * 1.4) : 1,
          rt = 0.5 * (J + re),
          He = 0.5 * (H + S),
          _e = 0.5 * (J - re),
          nt = 0.5 * (H - S),
          be = K * P * Ve,
          ve = oe * P * $ * $e;
        leftReal[b] = rt * be + _e * ve, leftImag[b] = He * be + nt * ve, rightReal[b] = rt * be - _e * ve, rightImag[b] = He * be - nt * ve;
      }
    }
    const signalL = new Float32Array(paddedLength),
      signalR = new Float32Array(paddedLength),
      weights = new Float32Array(paddedLength);
    for (let L = 0; L < frames; L++) {
      const E = L * HOP;
      for (let d = 0; d < N_FFT; d++) weights[E + d] += hann[d] * hann[d];
      for (let d = 0; d < NUM_BINS; d++) {
        const b = d * frames + L;
        if (realScratch[d] = leftReal[b], imagScratch[d] = leftImag[b], d > 0 && d < NUM_BINS - 1) {
          const J = N_FFT - d;
          realScratch[J] = leftReal[b], imagScratch[J] = -leftImag[b];
        }
      }
      ifftInPlace(realScratch, imagScratch);
      for (let d = 0; d < N_FFT; d++) signalL[E + d] += realScratch[d] * hann[d];
      for (let d = 0; d < NUM_BINS; d++) {
        const b = d * frames + L;
        if (realScratch[d] = rightReal[b], imagScratch[d] = rightImag[b], d > 0 && d < NUM_BINS - 1) {
          const J = N_FFT - d;
          realScratch[J] = rightReal[b], imagScratch[J] = -rightImag[b];
        }
      }
      ifftInPlace(realScratch, imagScratch);
      for (let d = 0; d < N_FFT; d++) signalR[E + d] += realScratch[d] * hann[d];
    }
    const outL = new Float32Array(trimLength),
      outR = new Float32Array(trimLength);
    for (let L = 0; L < trimLength; L++) {
      const E = PAD + trimStart + L,
        d = weights[E] > 1e-8 ? weights[E] : 1;
      outL[L] = softPeak(0.86 * signalL[E] / d), outR[L] = softPeak(0.86 * signalR[E] / d);
    }
    return prediction.dispose(), {
      outL: outL,
      outR: outR,
      inferMs: inferMs
    };
  });
}
self.onmessage = async (event: MessageEvent) => {
  const msg = event.data;
  if (!msg || typeof msg !== 'object') return;

  if (msg.type === 'init') {
    try {
      await ensureSession(msg.modelBytes);
      (self as any).postMessage({ type: 'ready' });
    } catch (err: any) {
      (self as any).postMessage({ type: 'error', message: err?.message || 'ONNX init failed' });
    }
    return;
  }

  if (msg.type === 'separate') {
    const { id, startSample, trimStart, trimLength, left, right } = msg;
    try {
      const mixL = left instanceof Float32Array ? left : new Float32Array(left);
      const mixR = right instanceof Float32Array ? right : new Float32Array(right);
      const { outL, outR, inferMs } = await separateChunk(mixL, mixR, trimStart, trimLength);
      (self as any).postMessage(
        {
          type: 'chunk',
          id,
          startSample,
          left: outL,
          right: outR,
          inferMs,
        },
        [outL.buffer, outR.buffer]
      );
    } catch (err: any) {
      (self as any).postMessage({
        type: 'chunkError',
        id,
        message: err?.message || 'Separation failed',
      });
    }
  }
};
