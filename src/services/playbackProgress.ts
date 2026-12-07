import { useSyncExternalStore } from 'react';

let currentProgress = 0;
const listeners = new Set<() => void>();

/**
 * Publishes normalized [0, 1] track progress to leaf seeker/timer subscribers
 * without re-rendering App root or scrollable views/queues.
 */
export function publishPlaybackProgress(nextProgress: number): void {
  const clamped = Number.isFinite(nextProgress) ? Math.max(0, Math.min(1, nextProgress)) : 0;
  if (Math.abs(clamped - currentProgress) < 0.0005 && clamped !== 0 && clamped !== 1) {
    return;
  }
  currentProgress = clamped;
  listeners.forEach((cb) => cb());
}

export function getPlaybackProgressSnapshot(): number {
  return currentProgress;
}

function subscribePlaybackProgress(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

/** Subscribes a leaf timeline component directly to normalized [0, 1] playback progress. */
export function usePlaybackProgress(): number {
  return useSyncExternalStore(
    subscribePlaybackProgress,
    getPlaybackProgressSnapshot,
    getPlaybackProgressSnapshot
  );
}
