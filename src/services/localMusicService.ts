// ============================================================
// VEENA — Local Music Service
// Bridges native MediaStore audio on Android with zero-lag caching,
// luxury Apple Music-style audio badges (FLAC 24-bit, 320 kbps),
// and dedicated local playback.
// ============================================================

import { Capacitor } from '@capacitor/core';
import { Track } from '../types/music';
import { mediaNotificationService } from './mediaNotification';

const STORAGE_KEY_TRACKS = 'veena_local_tracks_v2';
const STORAGE_KEY_TIMESTAMP = 'veena_local_scan_time_v2';

export interface LocalScanResult {
  tracks: Track[];
  count: number;
  permissionDenied: boolean;
  totalSizeBytes: number;
  totalSizeFormatted: string;
}

class LocalMusicService {
  private _cachedTracks: Track[] = [];
  private _isScanning = false;

  constructor() {
    this.loadCache();
  }

  private loadCache(): void {
    try {
      const raw = localStorage.getItem(STORAGE_KEY_TRACKS);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          // Drop transient browser blob: URLs that expire across page reloads
          this._cachedTracks = parsed.filter(
            (t: Track) => t && t.streamUrl && !t.streamUrl.startsWith('blob:')
          );
        }
      }
    } catch (e) {
      console.warn('[VEENA LocalMusic] Failed to read cached tracks:', e);
      this._cachedTracks = [];
    }
  }

  public getCachedTracks(): Track[] {
    if (this._cachedTracks.length === 0) {
      this.loadCache();
    }
    return this._cachedTracks;
  }

  public getCachedStats(): { count: number; totalSizeFormatted: string; lastScanTime: number } {
    const tracks = this.getCachedTracks();
    const totalBytes = tracks.reduce((acc, t) => acc + (t.fileSize || 0), 0);
    const lastScanTime = Number(localStorage.getItem(STORAGE_KEY_TIMESTAMP) || 0);

    return {
      count: tracks.length,
      totalSizeFormatted: this.formatBytes(totalBytes),
      lastScanTime,
    };
  }

  public formatBytes(bytes: number): string {
    if (!bytes || bytes <= 0) return '0 MB';
    const mb = bytes / (1024 * 1024);
    if (mb >= 1024) {
      return `${(mb / 1024).toFixed(1)} GB`;
    }
    return `${Math.round(mb)} MB`;
  }

  public async scanDevice(includeAllAudio = false): Promise<LocalScanResult> {
    if (this._isScanning) {
      return {
        tracks: this._cachedTracks,
        count: this._cachedTracks.length,
        permissionDenied: false,
        totalSizeBytes: this._cachedTracks.reduce((acc, t) => acc + (t.fileSize || 0), 0),
        totalSizeFormatted: this.formatBytes(this._cachedTracks.reduce((acc, t) => acc + (t.fileSize || 0), 0)),
      };
    }

    this._isScanning = true;

    try {
      if (Capacitor.isNativePlatform()) {
        const res = await mediaNotificationService.getLocalAudioTracks(includeAllAudio);
        if (res.permissionDenied) {
          this._isScanning = false;
          return {
            tracks: [],
            count: 0,
            permissionDenied: true,
            totalSizeBytes: 0,
            totalSizeFormatted: '0 MB',
          };
        }

        const mappedTracks: Track[] = (res.tracks || []).map((raw: any) => ({
          id: String(raw.id || `local_${Math.random()}`),
          title: raw.title || 'Unknown Track',
          artist: raw.artist || 'Device Audio',
          album: raw.album || 'Local Storage',
          duration: Number(raw.duration) || 0,
          artworkUrl: raw.artwork || '',
          streamUrl: raw.streamUrl || '',
          source: 'local' as const,
          formatBadge: raw.format || 'MP3',
          fileSize: Number(raw.size) || 0,
          dateAdded: Number(raw.dateAdded) || 0,
          isLossless: (raw.format || '').includes('FLAC') || (raw.format || '').includes('WAV'),
          quality: (raw.format || '').includes('FLAC') ? 'lossless' : 'high',
        }));

        this._cachedTracks = mappedTracks;
        try {
          localStorage.setItem(STORAGE_KEY_TRACKS, JSON.stringify(mappedTracks));
          localStorage.setItem(STORAGE_KEY_TIMESTAMP, String(Date.now()));
        } catch (storageErr) {
          console.warn('[VEENA LocalMusic] Failed to persist tracks to localStorage:', storageErr);
        }

        const totalBytes = mappedTracks.reduce((acc, t) => acc + (t.fileSize || 0), 0);
        return {
          tracks: mappedTracks,
          count: mappedTracks.length,
          permissionDenied: false,
          totalSizeBytes: totalBytes,
          totalSizeFormatted: this.formatBytes(totalBytes),
        };
      } else {
        // Desktop / Web Browser Fallback: Return cached or mock tracks
        const tracks = this.getCachedTracks();
        const totalBytes = tracks.reduce((acc, t) => acc + (t.fileSize || 0), 0);
        return {
          tracks,
          count: tracks.length,
          permissionDenied: false,
          totalSizeBytes: totalBytes,
          totalSizeFormatted: this.formatBytes(totalBytes),
        };
      }
    } finally {
      this._isScanning = false;
    }
  }

  public async requestPermissions(): Promise<boolean> {
    return await mediaNotificationService.requestStoragePermissions();
  }

  /**
   * Browser file input helper for desktop/web testing
   */
  public addWebFiles(files: FileList | File[]): Track[] {
    const newTracks: Track[] = Array.from(files).map((f, idx) => {
      const url = URL.createObjectURL(f);
      const name = f.name.replace(/\.[^/.]+$/, '');
      const isFlac = f.type.includes('flac') || f.name.endsWith('.flac');
      const isWav = f.type.includes('wav') || f.name.endsWith('.wav');
      return {
        id: `web_local_${Date.now()}_${idx}`,
        title: name,
        artist: 'Local File',
        album: 'Browser Uploads',
        duration: 0,
        artworkUrl: '',
        streamUrl: url,
        source: 'local' as const,
        formatBadge: isFlac ? 'FLAC 24-bit' : isWav ? 'WAV' : '320 kbps',
        fileSize: f.size,
        dateAdded: Math.floor(Date.now() / 1000),
        isLossless: isFlac || isWav,
        quality: isFlac ? 'lossless' : 'high',
      };
    });

    this._cachedTracks = [...newTracks, ...this._cachedTracks];
    try {
      const persistent = this._cachedTracks.filter(t => t.streamUrl && !t.streamUrl.startsWith('blob:'));
      localStorage.setItem(STORAGE_KEY_TRACKS, JSON.stringify(persistent));
    } catch (_) {}
    return this._cachedTracks;
  }
}

export const localMusicService = new LocalMusicService();
