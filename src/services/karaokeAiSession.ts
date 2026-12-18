// Buffer three-second Open-Unmix windows around the playhead, with DSP underneath.
import { getKaraokeAiModelBytes } from './karaokeAiPack';

export type KaraokeEngineMode = 'off' | 'dsp' | 'preparing-ai' | 'ai' | 'fallback-dsp';

const MODEL_SAMPLE_RATE = 44100;
const CHUNK_SECONDS = 3;
const CONTEXT_SECONDS = 0.75;
const BLEND_SECONDS = .04;
const MAX_DECODE_BYTES = 95 * 1024 * 1024;

function resampleRangeLinear(
  src: Float32Array,
  srcStart: number,
  srcLen: number,
  targetLen: number
): Float32Array {
  if (srcLen === targetLen) {
    return src.slice(srcStart, srcStart + srcLen);
  }
  const out = new Float32Array(targetLen);
  if (srcLen <= 1 || targetLen <= 1) {
    if (srcLen > 0) out.fill(src[srcStart] ?? 0);
    return out;
  }
  const ratio = (srcLen - 1) / (targetLen - 1);
  const maxSrcIdx = src.length - 1;
  for (let i = 0; i < targetLen; i++) {
    const pos = i * ratio;
    const localIdx = Math.floor(pos);
    const frac = pos - localIdx;
    const sIdx = Math.min(maxSrcIdx, srcStart + localIdx);
    const sNext = Math.min(maxSrcIdx, sIdx + 1);
    const a = src[sIdx];
    out[i] = a + (src[sNext] - a) * frac;
  }
  return out;
}

export interface KaraokeAiSessionOptions {
  trackId: string;
  srcUrl: string;
  ctx: AudioContext;
  mixerNode: AudioWorkletNode;
  getCurrentTimeSec: () => number;
  onStatus: (status: KaraokeEngineMode, detail?: string) => void;
}

export class KaraokeAiSession {
  private readonly trackId: string;
  private readonly srcUrl: string;
  private readonly ctx: AudioContext;
  private readonly mixerNode: AudioWorkletNode;
  private readonly getCurrentTimeSec: () => number;
  private readonly onStatus: (status: KaraokeEngineMode, detail?: string) => void;

  private readonly abortCtrl = new AbortController();
  private worker: Worker | null = null;
  private disposed = false;
  private decodedBuffer: AudioBuffer | null = null;
  private srcRate = MODEL_SAMPLE_RATE;
  private durationSec = 0;
  private totalChunks = 0;

  private completedChunks = new Set<number>();
  private inFlight = false;
  private workerReady = false;
  private timeout?: ReturnType<typeof setTimeout>;

  private armTimeout(ms: number) {
    clearTimeout(this.timeout);
    this.timeout = setTimeout(() => {
      this.yieldToDsp('fallback-dsp', 'PureVoice timed out · Instant karaoke is on');
    }, ms);
  }
  private consecutiveSlowChunks = 0;
  private chunksCompletedCount = 0;

  constructor(opts: KaraokeAiSessionOptions) {
    this.trackId = opts.trackId;
    this.srcUrl = opts.srcUrl;
    this.ctx = opts.ctx;
    this.mixerNode = opts.mixerNode;
    this.getCurrentTimeSec = opts.getCurrentTimeSec;
    this.onStatus = opts.onStatus;
  }

  public getTrackId(): string {
    return this.trackId;
  }

  public isDisposed(): boolean {
    return this.disposed;
  }

  private playhead(time = this.getCurrentTimeSec()) {
    return Math.max(0, Math.min(this.totalChunks - 1, Math.floor(time / CHUNK_SECONDS)));
  }

  public notifyMixerUsingAi(usingAi: boolean) {
    if (this.disposed || !this.decodedBuffer) return;
    this.onStatus(usingAi ? 'ai' : 'preparing-ai');
  }

  public forgetChunk(startSample: number) {
    this.completedChunks.delete(Math.round(startSample / (this.ctx.sampleRate * CHUNK_SECONDS)));
  }

  public notifySeek(time: number) {
    if (this.disposed || !this.totalChunks) return;
    const target = this.playhead(time);
    if (!this.completedChunks.has(target)) this.onStatus('preparing-ai');
    this.pumpNextChunk(target);
  }

  public async start(): Promise<void> {
    if (this.disposed) return;
    this.onStatus('preparing-ai');
    this.armTimeout(30000);
    try {
      const modelBytes = await getKaraokeAiModelBytes();
      if (this.disposed) return;
      if (!modelBytes) throw new Error('Model unavailable');
      const fetchRes = await fetch(this.srcUrl, {
        signal: this.abortCtrl.signal,
        mode: 'cors',
      });
      if (!fetchRes.ok) {
        throw new Error(`HTTP ${fetchRes.status}`);
      }
      const contentLen = Number(fetchRes.headers.get('content-length') || 0);
      if (contentLen > MAX_DECODE_BYTES) {
        throw new Error('Track exceeds AI buffer limit');
      }

      const arrayBuf = await fetchRes.arrayBuffer();
      if (this.disposed) return;
      if (arrayBuf.byteLength > MAX_DECODE_BYTES) {
        throw new Error('Track exceeds AI buffer limit');
      }

      const decoded = await this.ctx.decodeAudioData(arrayBuf);
      if (this.disposed) return;

      this.decodedBuffer = decoded;
      this.srcRate = decoded.sampleRate || MODEL_SAMPLE_RATE;
      this.durationSec = decoded.duration || decoded.length / this.srcRate;
      this.totalChunks = Math.max(1, Math.ceil(this.durationSec / CHUNK_SECONDS));

      if (!this.durationSec || !Number.isFinite(this.durationSec)) throw new Error('Invalid duration');
      this.armTimeout(15000);
      await this.initWorker(modelBytes);
      if (this.disposed) return;
      this.workerReady = true;
      this.mixerNode.port.postMessage({ type: 'mode', aiEnabled: true, trackEnd: Math.round(this.durationSec * this.ctx.sampleRate) });
      this.pumpNextChunk();
    } catch (err: any) {
      if (this.disposed) return;
      console.warn('[VEENA AI Karaoke] Yielding to STFT DSP:', err?.message || err);
      this.yieldToDsp('fallback-dsp', 'PureVoice unavailable · Instant karaoke is on');
    }
  }

  private initWorker(modelBytes: ArrayBuffer): Promise<void> {
    return new Promise((resolve, reject) => {
      if (this.disposed) {
        reject(new Error('Disposed'));
        return;
      }
      const worker = new Worker(new URL('../workers/karaokeAi.worker.ts', import.meta.url), {
        type: 'module',
      });
      this.worker = worker;

      const handleReadyOrError = (event: MessageEvent) => {
        const msg = event.data;
        if (!msg || typeof msg !== 'object') return;
        if (msg.type === 'ready') {
          worker.removeEventListener('message', handleReadyOrError);
          worker.addEventListener('message', this.handleWorkerMessage);
          resolve();
        } else if (msg.type === 'error') {
          worker.removeEventListener('message', handleReadyOrError);
          reject(new Error(msg.message || 'AI worker initialization failed'));
        }
      };

      worker.addEventListener('message', handleReadyOrError);
      this.abortCtrl.signal.addEventListener('abort', () => reject(new Error('Session stopped')), { once: true });
      worker.addEventListener('error', (ev) => {
        this.yieldToDsp('fallback-dsp', 'PureVoice unavailable · Instant karaoke is on');
        reject(new Error(ev?.message || 'Worker load failure'));
      }, { once: true });

      worker.postMessage({ type: 'init', modelBytes }, [modelBytes]);
    });
  }

  private handleWorkerMessage = (event: MessageEvent) => {
    if (this.disposed || !this.worker) return;
    clearTimeout(this.timeout);
    this.inFlight = false;
    const msg = event.data;
    if (msg.type !== 'chunk') {
      this.yieldToDsp('fallback-dsp', 'PureVoice unavailable · Instant karaoke is on');
      return;
    }
    const index = Number(msg.startSample);
    const rate = this.ctx.sampleRate;
    const start = index * CHUNK_SECONDS;
    const end = Math.min(this.durationSec, start + CHUNK_SECONDS);
    const startSample = Math.round(start * rate);
    const coreEnd = Math.round(end * rate);
    const length = Math.round(Math.min(this.durationSec, end + BLEND_SECONDS) * rate) - startSample;
    const convert = (audio: Float32Array) => rate === MODEL_SAMPLE_RATE
      ? audio : resampleRangeLinear(audio, 0, audio.length, length);
    const left = convert(msg.left), right = convert(msg.right);
    this.mixerNode.port.postMessage({ type: 'chunk', startSample, coreEnd, left, right },
      [left.buffer, right.buffer]);
    this.completedChunks.add(index);
    this.chunksCompletedCount++;
    const slow = msg.inferMs > 0.9 * Math.max(500, (end - start) * 1000);
    this.consecutiveSlowChunks = this.chunksCompletedCount > 1 && slow ? this.consecutiveSlowChunks + 1 : 0;
    if (this.consecutiveSlowChunks >= 2) {
      this.yieldToDsp('fallback-dsp', 'Switched to Precision DSP for smooth playback');
      return;
    }
    // Only the audio worklet knows when buffered AI audio is actually being mixed.
    this.pumpNextChunk();
  };

  public refill() {
    if (this.totalChunks) this.pumpNextChunk();
  }

  private pumpNextChunk(target = this.playhead()): void {
    if (this.disposed || !this.workerReady || this.inFlight || !this.worker || !this.decodedBuffer) return;
    const limit = Math.min(this.totalChunks, target + 5);
    let nextIdx = target;
    while (nextIdx < limit && this.completedChunks.has(nextIdx)) nextIdx++;
    if (nextIdx >= limit) return;
    const buf = this.decodedBuffer;
    const srcL = buf.getChannelData(0);
    const srcR = buf.numberOfChannels > 1 ? buf.getChannelData(1) : srcL;
    const totalSrcLen = buf.length;

    const chunkStartSec = nextIdx * CHUNK_SECONDS;
    const chunkEndSec = Math.min(this.durationSec, (nextIdx + 1) * CHUNK_SECONDS);
    const ctxStartSec = Math.max(0, chunkStartSec - CONTEXT_SECONDS);
    const ctxEndSec = Math.min(this.durationSec, chunkEndSec + CONTEXT_SECONDS);

    const srcSliceStart = Math.max(0, Math.min(totalSrcLen - 1, Math.floor(ctxStartSec * this.srcRate)));
    const srcSliceEnd = Math.max(srcSliceStart + 1, Math.min(totalSrcLen, Math.ceil(ctxEndSec * this.srcRate)));
    const srcSliceLen = srcSliceEnd - srcSliceStart;

    const targetSliceStart44 = Math.round(ctxStartSec * MODEL_SAMPLE_RATE);
    const targetCoreStart44 = Math.round(chunkStartSec * MODEL_SAMPLE_RATE);
    const targetCoreEnd44 = Math.round(Math.min(this.durationSec, chunkEndSec + BLEND_SECONDS) * MODEL_SAMPLE_RATE);
    const targetSliceEnd44 = Math.round(ctxEndSec * MODEL_SAMPLE_RATE);

    const sliceLen44 = Math.max(1, targetSliceEnd44 - targetSliceStart44);
    const trimStart = Math.max(0, targetCoreStart44 - targetSliceStart44);
    const trimLength = Math.max(1, targetCoreEnd44 - targetCoreStart44);

    const segL = this.srcRate === MODEL_SAMPLE_RATE
      ? srcL.slice(srcSliceStart, srcSliceStart + sliceLen44)
      : resampleRangeLinear(srcL, srcSliceStart, srcSliceLen, sliceLen44);
    const segR = this.srcRate === MODEL_SAMPLE_RATE
      ? srcR.slice(srcSliceStart, srcSliceStart + sliceLen44)
      : resampleRangeLinear(srcR, srcSliceStart, srcSliceLen, sliceLen44);

    this.armTimeout(12000);
    this.inFlight = true;
    this.worker.postMessage(
      {
        type: 'separate',
        id: nextIdx,
        startSample: nextIdx,
        trimStart,
        trimLength,
        left: segL,
        right: segR,
      },
      [segL.buffer, segR.buffer]
    );
  }

  private yieldToDsp(mode: 'dsp' | 'fallback-dsp', detail?: string): void {
    if (this.disposed) return;
    this.disposed = true;
    this.abortCtrl.abort();
    try {
      this.mixerNode.port.postMessage({ type: 'reset', aiEnabled: false });
    } catch {}
    this.terminateWorker();
    this.decodedBuffer = null;
    this.onStatus(mode, detail);
  }

  private terminateWorker(): void {
    clearTimeout(this.timeout);
    this.workerReady = false;
    if (this.worker) {
      try {
        this.worker.terminate();
      } catch {}
      this.worker = null;
    }
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    try {
      this.abortCtrl.abort();
    } catch {}
    this.terminateWorker();
    this.decodedBuffer = null;
    try {
      this.mixerNode.port.postMessage({ type: 'reset', aiEnabled: false });
    } catch {}
  }
}
