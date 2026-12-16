import { distinctRecordings } from './recordingIdentity';

export function orderMix<T extends { id: string; title: string; artist: string; duration?: number }>(tracks: readonly T[], previousOpener?: string, keepLead = false): T[] {
  const mix = distinctRecordings(tracks);
  const first = keepLead ? 1 : 0;
  for (let index = mix.length - 1; index > first; index--) {
    const other = first + Math.floor(Math.random() * (index - first + 1));
    [mix[index], mix[other]] = [mix[other], mix[index]];
  }
  if (mix.length > first + 1 && mix[first].id === previousOpener) {
    [mix[first], mix[first + 1]] = [mix[first + 1], mix[first]];
  }
  return mix;
}
