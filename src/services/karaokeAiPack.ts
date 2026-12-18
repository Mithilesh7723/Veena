import { files, nativeFiles, readPrivateFile, savePrivateFile } from './offlineFiles';
// =========================================================
// VEENA — On-Demand AI Karaoke Pack Manager
// Streams, SHA-256 verifies, and caches the
// Open-Unmix UMX-HQ Vocals ONNX model in private files on Android and IndexedDB elsewhere so base
// APK / PWA startup stays minimal.
// =========================================================

export const KARAOKE_AI_MODEL_ID = 'umxhq-vocals-v1';
export const KARAOKE_AI_MODEL_SIZE_BYTES = 35_623_512;
export const KARAOKE_AI_MODEL_SHA256 =
  'f27742bb52b24cb039614dc76d0764e279df3eb2a9d6daa82c6daee3369ec747';
export const KARAOKE_AI_MODEL_URLS = [
  'https://huggingface.co/MixDirective/open-unmix-umxhq-vocals-onnx/resolve/main/model.onnx',
  'https://hf-mirror.com/MixDirective/open-unmix-umxhq-vocals-onnx/resolve/main/model.onnx',
] as const;

const DB_NAME = 'veena_karaoke_ai_db';
const STORE_NAME = 'packs';
const PREF_KEY = 'veena_karaoke_ai_pref';
const READY_CACHE_KEY = 'veena_karaoke_ai_cached';

export interface KaraokeAiPackStatus {
  supported: boolean;
  downloaded: boolean;
  preferred: boolean;
  downloading: boolean;
  progress: number; // 0..100
  sizeBytes: number;
  error: string | null;
}

const listeners = new Set<(status: KaraokeAiPackStatus) => void>();
let activeDownload: Promise<boolean> | null = null;
let statusState: KaraokeAiPackStatus = {
  supported: false,
  downloaded: false,
  preferred: false,
  downloading: false,
  progress: 0,
  sizeBytes: KARAOKE_AI_MODEL_SIZE_BYTES,
  error: null,
};

function readQuickFlag(): boolean {
  try {
    return localStorage.getItem(READY_CACHE_KEY) === '1';
  } catch {
    return false;
  }
}

function readPreferredFlag(): boolean {
  try {
    const val = localStorage.getItem(PREF_KEY);
    if (val === 'dsp') return false;
    if (val === 'ai') return true;
    return readQuickFlag();
  } catch {
    return false;
  }
}

function notify() {
  const snapshot = { ...statusState };
  for (const fn of listeners) {
    try {
      fn(snapshot);
    } catch {}
  }
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB unavailable'));
  });
}

async function idbGet(key: string): Promise<ArrayBuffer | null> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    db.close();
    const req = tx.objectStore(STORE_NAME).get(key);
    req.onsuccess = () => {
      const res = req.result;
      resolve(res instanceof ArrayBuffer ? res : null);
    };
    req.onerror = () => reject(req.error);
  });
}

async function idbPut(key: string, value: ArrayBuffer): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    db.close();
    tx.objectStore(STORE_NAME).put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function idbDelete(key: string | IDBKeyRange): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    db.close();
    tx.objectStore(STORE_NAME).delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function sha256Hex(buffer: ArrayBuffer): Promise<string | null> {
  if (typeof crypto === 'undefined' || !crypto.subtle?.digest) return null;
  const hash = await crypto.subtle.digest('SHA-256', buffer);
  return Array.from(new Uint8Array(hash))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function getKaraokeAiStatus(): KaraokeAiPackStatus {
  return { ...statusState };
}

export function subscribeKaraokeAiStatus(fn: (status: KaraokeAiPackStatus) => void): () => void {
  listeners.add(fn);
  fn({ ...statusState });
  return () => {
    listeners.delete(fn);
  };
}

async function eligible() {
  if (nativeFiles) return (await files.karaokeCapability()).supported === true;
  const ram = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
  return typeof ram === 'number' && ram >= 6;
}

let checking: Promise<boolean> | undefined;
async function checkPack() {
  const key = KARAOKE_AI_MODEL_ID;
  if (nativeFiles && (await files.file({ key, op: 'stat' })).exists) {
    const db = await openDb().catch(() => null);
    if (db) {
      const legacy = await new Promise<boolean>(resolve => {
        const req = db.transaction(STORE_NAME).objectStore(STORE_NAME).count(key);
        req.onsuccess = () => resolve(req.result > 0);
        req.onerror = () => resolve(false);
      });
      db.close();
      if (legacy && await readPrivateFile(key).catch(() => null)) await idbDelete(key).catch(() => {});
    }
    return true;
  }
  const old = await idbGet(key);
  if (!old || await sha256Hex(old) !== KARAOKE_AI_MODEL_SHA256) return false;
  if (nativeFiles) {
    try {
      await savePrivateFile(key, old);
      if (await readPrivateFile(key)) await idbDelete(key);
    } catch { /* The verified IndexedDB copy remains usable. */ }
  }
  return true;
}

export async function refreshKaraokeAiStatus(): Promise<KaraokeAiPackStatus> {
  try {
    if (!(await eligible().catch(() => false))) {
      statusState = { ...statusState, supported: false, downloaded: false, preferred: false };
      notify();
      return getKaraokeAiStatus();
    }
    statusState.supported = true;
    const replacingKim = localStorage.getItem('veena_kim_cached') === '1';
    if (replacingKim) {
      await idbDelete(IDBKeyRange.bound('stem:', 'stem;')).catch(() => {});
      await idbDelete('kim-vocal-2-v1').catch(() => {});
      localStorage.removeItem('veena_kim_cached');
      localStorage.removeItem('veena_kim_pref');
    }
    checking ??= checkPack().finally(() => { checking = undefined; });
    const hasPack = await checking;
    if (!hasPack && replacingKim && nativeFiles) {
      await downloadKaraokeAiPack();
      return getKaraokeAiStatus();
    }
    try {
      if (hasPack) localStorage.setItem(READY_CACHE_KEY, '1');
      else localStorage.removeItem(READY_CACHE_KEY);
    } catch {}
    statusState = {
      ...statusState,
      downloaded: hasPack,
      preferred: hasPack ? readPreferredFlag() : false,
      sizeBytes: KARAOKE_AI_MODEL_SIZE_BYTES,
    };
  } catch {
    statusState = { ...statusState, downloaded: false, preferred: false };
  }
  notify();
  return getKaraokeAiStatus();
}

export function setKaraokeAiPreferred(enabled: boolean): void {
  if (enabled && !statusState.supported) return;
  try {
    localStorage.setItem(PREF_KEY, enabled ? 'ai' : 'dsp');
  } catch {}
  statusState = { ...statusState, preferred: enabled && statusState.downloaded };
  notify();
}

export async function getKaraokeAiModelBytes(): Promise<ArrayBuffer | null> {
  try {
    if (!statusState.supported) return null;
    if (checking) await checking;
    if (nativeFiles) {
      const local = await readPrivateFile(KARAOKE_AI_MODEL_ID).catch(() => null);
      if (local) return local;
    }
    const buf = await idbGet(KARAOKE_AI_MODEL_ID);
    if (!buf || await sha256Hex(buf) !== KARAOKE_AI_MODEL_SHA256) return null;
    return buf;
  } catch {
    return null;
  }
}

export async function downloadKaraokeAiPack(): Promise<boolean> {
  if (!statusState.supported) return false;
  if (activeDownload) return activeDownload;

  activeDownload = (async () => {
    statusState = { ...statusState, downloading: true, progress: 0, error: null };
    notify();

    try {
      if (checking) await checking;
      if (nativeFiles) {
        const subscription = await files.addListener('modelProgress', ({ progress }) => {
          statusState = { ...statusState, progress };
          notify();
        });
        try { await files.installModel(); }
        finally { await subscription.remove(); }
      } else {
        let downloadedBuf: ArrayBuffer | null = null;
        let lastErr: Error | null = null;

        for (const url of KARAOKE_AI_MODEL_URLS) {
          try {
            const resp = await fetch(url, { mode: 'cors' });
            if (!resp.ok) throw new Error(`HTTP ${resp.status}`);

            const rawLen = Number(resp.headers.get('content-length'));
            const contentLen = Number.isFinite(rawLen) && rawLen > 0 ? rawLen : KARAOKE_AI_MODEL_SIZE_BYTES;
            const reader = resp.body?.getReader();
            if (!reader) {
              downloadedBuf = await resp.arrayBuffer();
            } else {
              const chunks: Uint8Array[] = [];
              let received = 0;
              while (true) {
                const { done, value } = await reader.read();
                if (done) break;
                if (value) {
                  chunks.push(value);
                  received += value.byteLength;
                  const rawPct = Math.round((received / Math.max(contentLen, 1)) * 100);
                  const pct = Number.isFinite(rawPct) ? Math.max(0, Math.min(99, rawPct)) : 0;
                  if (pct !== statusState.progress) {
                    statusState = { ...statusState, progress: pct };
                    notify();
                  }
                }
              }
              const merged = new Uint8Array(received);
              let offset = 0;
              for (const c of chunks) {
                merged.set(c, offset);
                offset += c.byteLength;
              }
              downloadedBuf = merged.buffer;
            }
            if (downloadedBuf && downloadedBuf.byteLength > 10_000_000) break;
          } catch (err: any) {
            lastErr = err instanceof Error ? err : new Error(String(err));
            downloadedBuf = null;
          }
        }

        if (!downloadedBuf) {
          throw lastErr || new Error('Could not download AI karaoke pack');
        }

        const digest = await sha256Hex(downloadedBuf);
        if (digest !== KARAOKE_AI_MODEL_SHA256) {
          throw new Error('Downloaded AI model checksum mismatch');
        }

        await idbPut(KARAOKE_AI_MODEL_ID, downloadedBuf);
      }
      try {
        localStorage.setItem(READY_CACHE_KEY, '1');
        localStorage.setItem(PREF_KEY, 'ai');
      } catch {}

      statusState = {
        supported: true,
        downloaded: true,
        preferred: true,
        downloading: false,
        progress: 100,
        sizeBytes: KARAOKE_AI_MODEL_SIZE_BYTES,
        error: null,
      };
      notify();
      return true;
    } catch (err: any) {
      statusState = {
        ...statusState,
        downloading: false,
        progress: 0,
        error: err?.message || 'Download failed. Check internet connection.',
      };
      notify();
      return false;
    } finally {
      activeDownload = null;
    }
  })();

  return activeDownload;
}

export async function deleteKaraokeAiPack(): Promise<void> {
  if (activeDownload) await activeDownload;
  if (checking) await checking;
  if (nativeFiles) await files.file({ key: KARAOKE_AI_MODEL_ID, op: 'delete' });
  try {
    await idbDelete(KARAOKE_AI_MODEL_ID);
  } catch {}
  try {
    localStorage.removeItem(READY_CACHE_KEY);
    localStorage.removeItem(PREF_KEY);
  } catch {}
  statusState = {
    supported: statusState.supported,
    downloaded: false,
    preferred: false,
    downloading: false,
    progress: 0,
    sizeBytes: KARAOKE_AI_MODEL_SIZE_BYTES,
    error: null,
  };
  notify();
}
