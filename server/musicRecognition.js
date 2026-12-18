import cors from 'cors';
import express from 'express';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
const auddToken = process.env.VEENA_AUDD_TOKEN?.trim();
if (!auddToken) throw new Error('AudD requires VEENA_AUDD_TOKEN.');
const captureMs = 10000;
const sampleRate = '44100';
const formats = new Map([
  ['audio/webm', 'matroska'], ['audio/ogg', 'ogg'], ['audio/mp4', 'mov'], ['audio/wav', 'wav'],
]);
const origins = (process.env.VEENA_RECOGNITION_ORIGINS ??
  'https://localhost,http://localhost:5173,http://127.0.0.1:5173').split(',').map(origin => origin.trim());

const app = express();
app.disable('x-powered-by');
app.use(cors({ origin: origins, methods: ['GET', 'POST'], allowedHeaders: ['Content-Type'] }));
let busy = false;

app.get('/api/identify-song', (_req, res) => {
  res.json({ captureMs });
});

async function recognizeWithAudD(recording) {
  const form = new FormData();
  form.set('api_token', auddToken);
  form.set('file', new Blob([await readFile(recording)], { type: 'audio/wav' }), 'recording.wav');
  const response = await fetch('https://api.audd.io/', {
    method: 'POST',
    body: form,
    redirect: 'error',
    signal: AbortSignal.timeout(10000),
  });
  if (response.status === 429) {
    throw Object.assign(new Error('AudD is busy.'), { code: 'RECOGNITION_BUSY' });
  }
  if (!response.ok) {
    throw Object.assign(new Error('AudD HTTP request failed.'), { code: `AUDD_HTTP_${response.status}` });
  }
  const data = await response.json();
  if (data?.status !== 'success') {
    const code = data?.error?.error_code;
    throw Object.assign(new Error('AudD recognition failed.'), {
      code: Number.isInteger(code) ? `AUDD_${code}` : 'AUDD_INVALID_RESPONSE',
    });
  }
  return data.result;
}

app.post('/api/identify-song', express.json({ limit: '2mb' }), async (req, res) => {
  const { mime, audio } = req.body ?? {};
  const format = formats.get(mime);
  if (!format || typeof audio !== 'string' || !audio || !/^[A-Za-z0-9+/]+={0,2}$/.test(audio)) {
    res.status(400).json({ error: 'Expected a short audio recording' });
    return;
  }
  if (busy) {
    res.status(429).json({ error: 'Recognition is busy. Try again shortly.' });
    return;
  }

  busy = true;
  let directory;
  let invalidAudio = true;
  try {
    directory = await mkdtemp(join(tmpdir(), 'veena-recognition-'));
    const input = join(directory, 'recording');
    const query = join(directory, 'query.wav');
    await writeFile(input, Buffer.from(audio, 'base64'));
    const { stderr: levels } = await run('ffmpeg', [
      '-nostdin', '-v', 'info', '-protocol_whitelist', 'file,pipe',
      '-f', format, '-i', input, '-t', String(captureMs / 1000 + 2),
      '-map', '0:a:0', '-af', 'volumedetect', '-ac', '1', '-ar', sampleRate, query,
    ], { timeout: 7000, maxBuffer: 128 * 1024 });
    invalidAudio = false;

    const average = Number(/mean_volume:\s*(-?[\d.]+)/.exec(levels)?.[1] ?? -91);
    const peak = Number(/max_volume:\s*(-?[\d.]+)/.exec(levels)?.[1] ?? -91);
    if (average < -58 && peak < -45) {
      res.json({ match: null, weakSignal: true });
      return;
    }
    // Apply a fixed lift for this clip. Keep peaks below clipping and leave healthy recordings alone.
    const gain = Math.min(18, -25 - average, -3 - peak);
    let prepared = query;
    if (gain >= 2) {
      prepared = join(directory, 'leveled.wav');
      await run('ffmpeg', ['-nostdin', '-v', 'error', '-i', query, '-af', `volume=${gain}dB`, prepared], { timeout: 5000 });
    }

    const match = await recognizeWithAudD(prepared);
    res.json({
      match: match && typeof match.title === 'string' && typeof match.artist === 'string'
        ? { title: match.title, artist: match.artist }
        : null,
    });
  } catch (error) {
    if (error.code === 'RECOGNITION_BUSY') {
      res.status(429).json({ error: 'Recognition is busy. Try again shortly.' });
    } else if (invalidAudio && typeof error.code === 'number') {
      res.status(422).json({ error: 'Could not read that microphone recording.' });
    } else {
      console.error('Song recognition failed', error.code ?? error.name);
      res.status(503).json({ error: 'Song recognition is unavailable.' });
    }
  } finally {
    if (directory) await rm(directory, { recursive: true, force: true }).catch(() => {});
    busy = false;
  }
});

app.use((error, _req, res, _next) => {
  res.status(error.status === 413 ? 413 : 400).json({ error: 'Invalid recording upload.' });
});

const port = Number(process.env.VEENA_RECOGNITION_PORT ?? 8770);
app.listen(port, '127.0.0.1', () => console.log(`Veena song recognition listening on 127.0.0.1:${port}`));
