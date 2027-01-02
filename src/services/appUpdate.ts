// =========================================================
// VEENA — In-App Release & Update Manager
// Checks Veena’s Netlify manifest, with public GitHub Releases as a migration fallback,
// structured consumer changelog parsing, and verified Android APK installation.
// =========================================================

import { Capacitor } from '@capacitor/core';
import { NativeMediaNotification } from '@/services/mediaNotification';

export const GITHUB_REPO_SLUG = 'Mithilesh7723/Veena-Releases';
export const RELEASES_LIST_API_URL = `https://api.github.com/repos/${GITHUB_REPO_SLUG}/releases?per_page=15`;
export const RELEASES_API_URL = `https://api.github.com/repos/${GITHUB_REPO_SLUG}/releases/latest`;
export const RELEASES_LATEST_URL = `https://github.com/${GITHUB_REPO_SLUG}/releases/latest`;
export const RELEASE_SIGNING_FINGERPRINT_SHA256 =
  '1b99c223b383a46144886bd2d45302f3e7227b31d185c9864b48ddcb6071babe';

export const APP_VERSION_RAW =
  (typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '1.2.6').replace(/^v/i, '');
export const APP_VERSION = `v${APP_VERSION_RAW}`;
export const APP_BUILD =
  typeof __APP_BUILD__ !== 'undefined' ? __APP_BUILD__ : 'Build 2026.12.09';

const UPDATE_CACHE_KEY = 'veena_update_cache_v2';
const DEFAULT_PASSIVE_TTL_MS = 6 * 60 * 60 * 1000;

export interface ReleaseNoteSection {
  heading: string;
  items: string[];
}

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
  releaseSections: ReleaseNoteSection[];
  publishedAt?: string;
  checkedAt: number;
  errorReason?: string;
}

export interface UpdateDownloadProgress {
  percent: number;
  downloadedBytes: number;
  totalBytes: number;
}

export interface InstallUpdateOutcome {
  stage: 'installer_launched' | 'needs_permission' | 'opened_browser' | 'error';
  fileName?: string;
  message?: string;
}

/** Normalize semver strings ("v1.0.3", "1.0.3-rc1") to numeric [major, minor, patch]. */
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

export function parseReleaseSections(body?: string): ReleaseNoteSection[] {
  if (!body) return [];
  const sections: ReleaseNoteSection[] = [];
  let current: ReleaseNoteSection | null = null;

  for (const rawLine of body.split('\n')) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    if (/^sha-?256\s*:/i.test(trimmed)) continue;

    const headingMatch = /^#{1,4}\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      const heading = headingMatch[1].replace(/\*\*/g, '').trim();
      if (heading) {
        current = { heading, items: [] };
        sections.push(current);
      }
      continue;
    }

    const cleanedItem = trimmed
      .replace(/^[-*•]\s+/, '')
      .replace(/\*\*([^*]+)\*\*/g, '$1')
      .replace(/`([^`]+)`/g, '$1')
      .trim();

    if (!cleanedItem) continue;
    if (!current) {
      current = { heading: "What's New", items: [] };
      sections.push(current);
    }
    current.items.push(cleanedItem);
  }

  return sections.filter((s) => s.items.length > 0);
}

function summarizeReleaseNotes(sections: ReleaseNoteSection[]): string {
  const flat = sections.flatMap((s) => s.items);
  return flat.slice(0, 2).join(' • ');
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
    const raw = memoryCache ? JSON.stringify(memoryCache) : localStorage.getItem(UPDATE_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as AppUpdateInfo;
    if (!parsed || !parsed.checkedAt || parsed.checkedAt > Date.now() || Date.now() - parsed.checkedAt >= maxAgeMs) return null;
    const cmp = compareSemver(parsed.latestVersion, APP_VERSION_RAW);
    return {
      ...parsed,
      currentVersion: APP_VERSION_RAW,
      releaseSections: Array.isArray(parsed.releaseSections) ? parsed.releaseSections : [],
      status: parsed.status === 'unavailable' ? 'unavailable' : cmp > 0 ? 'update_available' : 'up_to_date',
    };
  } catch {
    return null;
  }
}

function saveCachedUpdate(info: AppUpdateInfo): void {
  memoryCache = info;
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

let memoryCache: AppUpdateInfo | undefined;
let inFlight: Promise<AppUpdateInfo> | undefined;

export function nextUpdateDelay(): number {
  const info = loadCachedUpdate(DEFAULT_PASSIVE_TTL_MS);
  return info ? Math.max(0, info.checkedAt + DEFAULT_PASSIVE_TTL_MS - Date.now()) : 0;
}

export async function checkForAppUpdate({ force = false } = {}): Promise<AppUpdateInfo> {
  if (inFlight) return inFlight;
  if (!force) {
    const cached = loadCachedUpdate(DEFAULT_PASSIVE_TTL_MS);
    if (cached) return cached;
  }
  inFlight = fetchUpdate().then(info => {
    // Include failed attempts so an offline phone doesn't retry on every screen.
    saveCachedUpdate(info);
    return info;
  }).finally(() => { inFlight = undefined; });
  return inFlight;
}

async function fetchUpdate(): Promise<AppUpdateInfo> {
  const now = Date.now();

  const buildInfoFromRelease = (data: any): AppUpdateInfo | null => {
    const rawTag = String(data?.tag_name || '').trim();
    const remoteVersion = rawTag.replace(/^v/i, '');
    if (!remoteVersion || !parseSemver(remoteVersion)) return null;
    const asset = pickApkAsset(data?.assets, rawTag);
    const sections = parseReleaseSections(data?.body);
    const cmp = compareSemver(remoteVersion, APP_VERSION_RAW);
    return {
      status: cmp > 0 ? 'update_available' : 'up_to_date',
      currentVersion: APP_VERSION_RAW,
      latestVersion: remoteVersion,
      releaseUrl: data?.html_url || RELEASES_LATEST_URL,
      downloadUrl: asset.url,
      assetName: asset.name,
      sizeBytes: asset.sizeBytes,
      sha256: asset.sha256,
      notes: summarizeReleaseNotes(sections),
      releaseSections: sections,
      publishedAt: data?.published_at,
      checkedAt: now,
    };
  };

  // Pin the download to the exact APK checked here, even across a new release.
  for (const origin of ['https://veena.horizonflare.in', 'https://veena-horizonflare.netlify.app']) {
    const cloudTimeout = withTimeout(3500);
    try {
      const response = await fetch(origin + '/api/version', {
        signal: cloudTimeout.signal, cache: 'no-store', redirect: 'error', credentials: 'omit',
      });
      if (response.ok) {
        const m = await response.json();
        if (typeof m.version === 'string' && /^\d+\.\d+\.\d+$/.test(m.version)
            && typeof m.sha256 === 'string' && /^[a-f0-9]{64}$/.test(m.sha256)
            && Number.isSafeInteger(m.size) && m.size > 0) {
          const name = `Veena-v${m.version}-release.apk`;
          const info = buildInfoFromRelease({
            tag_name: 'v' + m.version, html_url: origin + '/#download',
            body: typeof m.notes === 'string' ? m.notes : '', published_at: m.publishedAt,
            assets: [{ name, size: m.size, digest: m.sha256, browser_download_url: origin + '/downloads/' + name }],
          });
          if (info) {
            return info;
          }
        }
      }
    } catch {
      // Offline, invalid JSON or custom domain not yet configured.
    } finally {
      cloudTimeout.cleanup();
    }
  }

  // Legacy lookup: list published releases & always select highest semver (handles multi-version jumps like v1.0.1 -> v1.1.0 cleanly)
  const listTimeout = withTimeout(5000);
  try {
    const res = await fetch(RELEASES_LIST_API_URL, {
      signal: listTimeout.signal,
      headers: { Accept: 'application/vnd.github+json' },
    });
    if (res.ok) {
      const releases = await res.json();
      if (Array.isArray(releases)) {
        const validReleases = releases
          .filter((r) => r && !r.draft && !r.prerelease && r.assets?.some((asset: any) => asset.name?.endsWith('.apk')) && parseSemver(String(r.tag_name || '').replace(/^v/i, '')))
          .sort((a, b) =>
            compareSemver(
              String(b.tag_name || '').replace(/^v/i, ''),
              String(a.tag_name || '').replace(/^v/i, '')
            )
          );
        const topRelease = validReleases[0];
        const info = topRelease ? buildInfoFromRelease(topRelease) : null;
        if (info) {
          return info;
        }
      }
    }
  } catch {
    // Fallback below handles rate limits or restricted endpoints
  } finally {
    listTimeout.cleanup();
  }

  // 2. Secondary lookup: GitHub /releases/latest API
  const apiTimeout = withTimeout(5000);
  try {
    const res = await fetch(RELEASES_API_URL, {
      signal: apiTimeout.signal,
      headers: { Accept: 'application/vnd.github+json' },
    });
    if (res.ok) {
      const data = await res.json();
      const info = buildInfoFromRelease(data);
      if (info) {
        return info;
      }
    }
  } catch {
    // Fallback below handles environments where api.github.com is unreachable or rate-limited
  } finally {
    apiTimeout.cleanup();
  }

  // 2. Fallback lookup: follow https://github.com/Mithilesh7723/Veena-Releases/releases/latest redirect URL
  const webTimeout = withTimeout(5000);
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
          releaseSections: [],
          checkedAt: now,
        };
        return info;
      }
    }
  } catch {
    // Offline or unreachable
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
    releaseSections: [],
    checkedAt: now,
    errorReason: 'offline',
  };
}

export async function downloadAndInstallAppUpdate(
  info: AppUpdateInfo,
  onProgress?: (progress: UpdateDownloadProgress) => void
): Promise<InstallUpdateOutcome> {
  if (!Capacitor.isNativePlatform()) {
    window.open(info.downloadUrl, '_blank', 'noopener,noreferrer');
    return { stage: 'opened_browser' };
  }

  let listenerHandle: { remove?: () => Promise<void> } | null = null;
  try {
    listenerHandle = await NativeMediaNotification.addListener('onUpdateDownloadProgress', (ev) => {
      onProgress?.({
        percent: Number(ev?.percent ?? 0),
        downloadedBytes: Number(ev?.downloadedBytes ?? 0),
        totalBytes: Number(ev?.totalBytes ?? 0),
      });
    });

    const result = await NativeMediaNotification.downloadAppUpdate({
      url: info.downloadUrl,
      expectedSha256: info.sha256,
      fileName: info.assetName,
    });

    if (result?.needsInstallPermission) {
      return {
        stage: 'needs_permission',
        fileName: result.fileName || info.assetName,
        message: 'Allow "Install unknown apps" for VEENA in Settings, then tap Install Update.',
      };
    }

    if (result?.launchedInstaller) {
      return {
        stage: 'installer_launched',
        fileName: result.fileName || info.assetName,
      };
    }

    return {
      stage: 'error',
      message: 'Package verified, but could not launch the Android installer.',
    };
  } catch (err: any) {
    return {
      stage: 'error',
      message: err?.message || 'Unable to download update right now.',
    };
  } finally {
    try {
      await listenerHandle?.remove?.();
    } catch {}
  }
}

export async function installCachedAppUpdate(fileName: string): Promise<InstallUpdateOutcome> {
  if (!Capacitor.isNativePlatform()) {
    return { stage: 'error', message: 'In-app installation is only supported on Android.' };
  }
  try {
    const res = await NativeMediaNotification.installDownloadedUpdate({ fileName });
    if (!res?.exists) {
      return { stage: 'error', message: 'Update package expired. Please download again.' };
    }
    if (res.needsInstallPermission) {
      return {
        stage: 'needs_permission',
        fileName,
        message: 'Permission still disabled — enable "Allow from this source" in Settings first.',
      };
    }
    if (res.launchedInstaller) {
      return { stage: 'installer_launched', fileName };
    }
    return { stage: 'error', message: 'Could not launch Android installer.' };
  } catch (err: any) {
    return { stage: 'error', message: err?.message || 'Unable to open Android installer.' };
  }
}
