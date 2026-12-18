import { Capacitor, registerPlugin } from '@capacitor/core';

export const songRecognitionUrl = Capacitor.getPlatform() === 'ios'
  ? undefined
  : import.meta.env.VITE_VEENA_RECOGNITION_URL?.trim();
export type SongMatch = { title: string; artist: string };
export type SongRecognitionResult = { match: SongMatch | null; weakSignal?: boolean };
type CaptureConfig = { captureMs: number };
const defaultCapture: CaptureConfig = { captureMs: 10000 };

const MicrophonePermission = registerPlugin<{ requestMicrophone(): Promise<{ granted: boolean }> }>('SongRecognition');
export const requestMicrophone = () => MicrophonePermission.requestMicrophone();

async function recordClip(
  signal: AbortSignal,
  captureMs: number,
  onListening: (stream: MediaStream) => void,
): Promise<Blob> {
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
    throw new Error('Microphone recording is unavailable on this device.');
  }
  if (Capacitor.getPlatform() === 'android' && !(await requestMicrophone()).granted) {
    throw new Error('Allow microphone access to identify a song.');
  }
  signal.throwIfAborted();
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: true },
  });
  try {
    signal.throwIfAborted();
    const mimeType = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus']
      .find(type => MediaRecorder.isTypeSupported(type));
    if (!mimeType) throw new Error('This device has no supported audio recorder.');
    const recorder = new MediaRecorder(stream, { mimeType });
    return await new Promise<Blob>((resolve, reject) => {
      const chunks: Blob[] = [];
      const stop = () => { if (recorder.state !== 'inactive') recorder.stop(); };
      const cancel = () => {
        stop();
        reject(new DOMException('Recording canceled', 'AbortError'));
      };
      const onVisibility = () => { if (document.hidden) cancel(); };
      const cleanup = () => {
        clearTimeout(timer);
        signal.removeEventListener('abort', cancel);
        document.removeEventListener('visibilitychange', onVisibility);
      };
      recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
      recorder.onstop = () => {
        cleanup();
        if (chunks.length) resolve(new Blob(chunks, { type: recorder.mimeType }));
        else reject(new Error('No audio was captured. Try again near the music.'));
      };
      recorder.onerror = () => { cleanup(); reject(new Error('Microphone recording failed.')); };
      recorder.start();
      const timer = window.setTimeout(stop, captureMs);
      signal.addEventListener('abort', cancel, { once: true });
      document.addEventListener('visibilitychange', onVisibility);
      onListening(stream);
    });
  } finally {
    stream.getTracks().forEach(track => track.stop());
  }
}

export async function identifyNearbySong(
  signal: AbortSignal,
  onListening: (stream: MediaStream, config: CaptureConfig) => void,
  onMatching: () => void,
): Promise<SongRecognitionResult> {
  if (!songRecognitionUrl) throw new Error('Song recognition is unavailable.');
  const settings = await fetch(songRecognitionUrl, { signal });
  if (!settings.ok && settings.status !== 404) throw new Error('Song recognition is unavailable.');
  const parsed = settings.ok ? await settings.json() as CaptureConfig : defaultCapture;
  const config = Number.isFinite(parsed.captureMs) && parsed.captureMs >= 4000 && parsed.captureMs <= 30000
    ? { captureMs: parsed.captureMs }
    : defaultCapture;
  const clip = await recordClip(signal, config.captureMs, stream => onListening(stream, config));
  signal.throwIfAborted();
  onMatching();
  const buffer = new Uint8Array(await clip.arrayBuffer());
  const audio = btoa(Array.from(buffer, byte => String.fromCharCode(byte)).join(''));
  const upload = new AbortController();
  const cancel = () => upload.abort();
  const deadline = window.setTimeout(cancel, 22000);
  signal.addEventListener('abort', cancel, { once: true });
  try {
    signal.throwIfAborted();
    const response = await fetch(songRecognitionUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mime: clip.type.split(';')[0], audio }),
      signal: upload.signal,
    });
    if (response.status === 429) throw new Error('Song recognition is busy. Try again shortly.');
    if (!response.ok) throw new Error('Couldn’t identify the song. Try again.');
    return await response.json() as SongRecognitionResult;
  } catch (error) {
    if (upload.signal.aborted && !signal.aborted) throw new Error('Matching timed out. Try again.');
    throw error;
  } finally {
    clearTimeout(deadline);
    signal.removeEventListener('abort', cancel);
  }
}
