// =========================================================
// VEENA — In-App Release & Update Manager
// Checks Mithilesh7723/Veena GitHub Releases cleanly with semver comparison
// and automatic github.com/releases/latest fallback if api.github.com is blocked.
// =========================================================

export const GITHUB_REPO_SLUG = 'Mithilesh7723/Veena';
export const RELEASES_API_URL = `https://api.github.com/repos/${GITHUB_REPO_SLUG}/releases/latest`;
export const RELEASES_LATEST_URL = `https://github.com/${GITHUB_REPO_SLUG}/releases/latest`;
export const RELEASE_SIGNING_FINGERPRINT_SHA256 =
  '1b99c223b383a46144886bd2d45302f3e7227b31d185c9864b48ddcb6071babe';

export const APP_VERSION_RAW =
  (typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '1.0.1').replace(/^v/i, '');
export const APP_VERSION = `v${APP_VERSION_RAW}`;
export const APP_BUILD =
  typeof __APP_BUILD__ !== 'undefined' ? __APP_BUILD__ : 'Build 2026.12.08';

const UPDATE_CACHE_KEY = 'veena_update_cache_v1';
const DEFAULT_PASSIVE_TTL_MS = 12 * 60 * 60 * 1000;

export interface AppUpdateInfo {
  status: 'update_available' | 'up_to_date' | 'unavailable';
  currentVersion: string;
  latestVersion: string;
  releaseUrl: string;
  downloadUrl: string;
  assetName: string;
  sizeBytes?: number;
  sha256?: string;
  notes?: string;
  publishedAt?: string;
  checkedAt: number;
  errorReason?: string;
}

/** Normalize semver strings ("v1.0.1", "1.0.1-rc1") to numeric [major, minor, patch]. */
export function parseSemver(ver: string): [number, number, number] | null {
  const cleaned = String(ver || '').trim().replace(/^v/i, '').split(/[-+]/)[0];
  const m = /^(\d+)(?:\.(\d+))?(?:\.(\d+))?$/.exec(cleaned);
  if (!m) return null;
  return [Number(m[1] || 0), Number(m[2] || 0), Number(m[3] || 0)];
}

/** Returns >0 when remote > current, 0 when equal, <0 when remote < current. */
export function compareSemver(remote: string, current: string): number {
  const r = parseSemver(remote);
  const c = parseSemver(current);
  if (!r || !c) return 0;
  for (let i = 0; i < 3; i++) {
    if (r[i] !== c[i]) return r[i] > c[i] ? 1 : -1;
  }
  return 0;
}

export function formatBytesCompact(bytes?: number): string {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}

function summarizeReleaseNotes(body?: string): string {
  if (!body) return '';
  const lines = body
    .split('\n')
    .map((l) => l.replace(/^#+\s*/, '').replace(/^[-*]\s*/, '• ').trim())
    .filter((l) => l && !/^sha-?256:/i.test(l));
  return lines.slice(0, 3).join('  ');
}

function pickApkAsset(assets: any[] | undefined, tagName: string): {
  name: string;
  url: string;
  sizeBytes?: number;
  sha256?: string;
} {
  const apks = Array.isArray(assets)
    ? assets.filter((a) => typeof a?.name === 'string' && a.name.toLowerCase().endsWith('.apk') && a.browser_download_url)
    : [];
  const preferredTag = tagName.startsWith('v') ? tagName : `v${tagName}`;
  const chosen =
    apks.find((a) => a.name === `Veena-${preferredTag}-release.apk`) ||
    apks.find((a) => a.name.toLowerCase().startsWith('veena-')) ||
    apks.find((a) => a.name === 'app-release.apk') ||
    apks[0];

  if (!chosen) {
    return {
      name: `Veena-${preferredTag}-release.apk`,
      url: `https://github.com/${GITHUB_REPO_SLUG}/releases/download/${preferredTag}/Veena-${preferredTag}-release.apk`,
    };
  }

  const rawDigest = typeof chosen.digest === 'string' ? chosen.digest.replace(/^sha256:/i, '') : undefined;
  return {
    name: chosen.name,
    url: chosen.browser_download_url,
    sizeBytes: typeof chosen.size === 'number' ? chosen.size : undefined,
    sha256: rawDigest,
  };
}

function loadCachedUpdate(maxAgeMs: number): AppUpdateInfo | null {
  try {
    const raw = localStorage.getItem(UPDATE_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as AppUpdateInfo;
    if (!parsed || !parsed.checkedAt || Date.now() - parsed.checkedAt > maxAgeMs) return null;
    if (parsed.currentVersion !== APP_VERSION_RAW) {
      // Re-evaluate cached latestVersion against newly installed version
      const cmp = compareSemver(parsed.latestVersion, APP_VERSION_RAW);
      return {
        ...parsed,
        currentVersion: APP_VERSION_RAW,
        status: cmp > 0 ? 'update_available' : 'up_to_date',
      };
    }
    return parsed;
  } catch {
    return null;
  }
}

function saveCachedUpdate(info: AppUpdateInfo): void {
  if (info.status === 'unavailable') return;
  try {
    localStorage.setItem(UPDATE_CACHE_KEY, JSON.stringify(info));
  } catch {}
}

function withTimeout(ms: number): { signal?: AbortSignal; cleanup: () => void } {
  if (typeof AbortController === 'undefined') return { cleanup: () => {} };
  const ac = new AbortController();
  const id = setTimeout(() => ac.abort(), ms);
  return { signal: ac.signal, cleanup: () => clearTimeout(id) };
}

export async function checkForAppUpdate(options: {
  force?: boolean;
  passiveTtlMs?: number;
} = {}): Promise<AppUpdateInfo> {
  const { force = false, passiveTtlMs = DEFAULT_PASSIVE_TTL_MS } = options;

  if (!force) {
    const cached = loadCachedUpdate(passiveTtlMs);
    if (cached) return cached;
  }

  const now = Date.now();

  // 1. Primary lookup: GitHub Releases REST API
  const apiTimeout = withTimeout(4500);
  try {
    const res = await fetch(RELEASES_API_URL, {
      signal: apiTimeout.signal,
      headers: { Accept: 'application/vnd.github+json' },
    });
    if (res.ok) {
      const data = await res.json();
      const rawTag = String(data?.tag_name || '').trim();
      const remoteVersion = rawTag.replace(/^v/i, '');
      if (remoteVersion && parseSemver(remoteVersion)) {
        const asset = pickApkAsset(data?.assets, rawTag);
        const cmp = compareSemver(remoteVersion, APP_VERSION_RAW);
        const info: AppUpdateInfo = {
          status: cmp > 0 ? 'update_available' : 'up_to_date',
          currentVersion: APP_VERSION_RAW,
          latestVersion: remoteVersion,
          releaseUrl: data?.html_url || `${RELEASES_LATEST_URL}`,
          downloadUrl: asset.url,
          assetName: asset.name,
          sizeBytes: asset.sizeBytes,
          sha256: asset.sha256,
          notes: summarizeReleaseNotes(data?.body),
          publishedAt: data?.published_at,
          checkedAt: now,
        };
        saveCachedUpdate(info);
        return info;
      }
    }
  } catch {
    // Fallback below handles environments where api.github.com is unreachable or rate-limited
  } finally {
    apiTimeout.cleanup();
  }

  // 2. Fallback lookup: follow https://github.com/Mithilesh7723/Veena/releases/latest redirect URL
  const webTimeout = withTimeout(4500);
  try {
    const res = await fetch(RELEASES_LATEST_URL, {
      method: 'GET',
      redirect: 'follow',
      signal: webTimeout.signal,
    });
    const match = /\/releases\/tag\/(v?[\d.]+[^/?#]*)/i.exec(res.url || '');
    if (match?.[1]) {
      const rawTag = match[1];
      const remoteVersion = rawTag.replace(/^v/i, '');
      if (parseSemver(remoteVersion)) {
        const tag = rawTag.startsWith('v') ? rawTag : `v${rawTag}`;
        const cmp = compareSemver(remoteVersion, APP_VERSION_RAW);
        const info: AppUpdateInfo = {
          status: cmp > 0 ? 'update_available' : 'up_to_date',
          currentVersion: APP_VERSION_RAW,
          latestVersion: remoteVersion,
          releaseUrl: `https://github.com/${GITHUB_REPO_SLUG}/releases/tag/${tag}`,
          downloadUrl: `https://github.com/${GITHUB_REPO_SLUG}/releases/download/${tag}/Veena-${tag}-release.apk`,
          assetName: `Veena-${tag}-release.apk`,
          checkedAt: now,
        };
        saveCachedUpdate(info);
        return info;
      }
    }
  } catch {
    // Offline or blocked
  } finally {
    webTimeout.cleanup();
  }

  return {
    status: 'unavailable',
    currentVersion: APP_VERSION_RAW,
    latestVersion: APP_VERSION_RAW,
    releaseUrl: RELEASES_LATEST_URL,
    downloadUrl: `${RELEASES_LATEST_URL}/download/Veena-${APP_VERSION}-release.apk`,
    assetName: `Veena-${APP_VERSION}-release.apk`,
    checkedAt: now,
    errorReason: 'offline',
  };
}
