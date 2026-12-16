import { registerPlugin, type PluginListenerHandle } from '@capacitor/core';

export type LauncherShortcut = 'needle' | 'playlists' | 'search' | 'dock';

export const LauncherShortcuts = registerPlugin<{
  addListener(event: 'shortcut', listener: (data: { action: LauncherShortcut }) => void): Promise<PluginListenerHandle>;
  showSearchKeyboard(): Promise<void>;
}>('LauncherShortcuts');

const POSITION_KEY = 'veena_launcher_playback_position';

export function readLauncherPosition(): { trackId: string; seconds: number } | null {
  try {
    const point = JSON.parse(localStorage.getItem(POSITION_KEY) ?? 'null');
    if (typeof point?.trackId === 'string' && Number.isFinite(point.seconds) && point.seconds >= 0) return point;
  } catch {}
  return null;
}

export function saveLauncherPosition(trackId: string, seconds: number) {
  if (!Number.isFinite(seconds) || seconds < 0) return;
  try {
    localStorage.setItem(POSITION_KEY, JSON.stringify({ trackId, seconds }));
  } catch {}
}
