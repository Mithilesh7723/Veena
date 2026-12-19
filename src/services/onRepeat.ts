import { isLiveRadioTrack, type ListeningSession, type Track } from '@/types/music';
import { recordingAliases, sameRecording } from './recordingIdentity';

export function onRepeat(history: ListeningSession[], liked: Set<string>, now = Date.now()) {
  const groups: { track: Track; count: number; days: Set<number>; recent: number; completion: number; saved: boolean }[] = [];
  const index = new Map<string, typeof groups>();
  for (const entry of history) {
    const track = entry.track;
    const age = (now - entry.startedAt) / 86400000;
    if (!track || age < 0 || age > 30 || isLiveRadioTrack(track) ||
      (entry.durationPlayed < 25 && entry.completionRatio < .6)) continue;
    const keys = ['id:' + track.id, ...recordingAliases(track)];
    let group = keys.flatMap(key => index.get(key) ?? []).find(g => sameRecording(g.track, track));
    if (!group) {
      group = { track, count: 0, days: new Set(), recent: 0, completion: 0, saved: false };
      groups.push(group);
      for (const key of keys) {
        const bucket = index.get(key) ?? [];
        bucket.push(group);
        index.set(key, bucket);
      }
    }
    group.count++;
    group.days.add(Math.floor(entry.startedAt / 86400000));
    group.recent += 2 ** (-age / 7);
    group.completion += Math.min(1, entry.completionRatio);
    group.saved ||= liked.has(track.id);
    if (!group.track.artworkUrl && track.artworkUrl) group.track = track;
  }
  // Return visits on different days are a proxy for deliberate replays.
  const score = (g: typeof groups[number]) => .35 * Math.log2(g.count + 1) +
    .25 * Math.log2(g.recent + 1) + .15 * g.completion / g.count +
    .15 * Math.log2(g.days.size + 1) + (g.saved ? .1 : 0);
  if (groups.length < 3 || !groups.some(g => g.count > 1)) return [];
  return groups.sort((a,b) => score(b) - score(a)).slice(0, 25)
    .map(g => ({ ...g.track, queueOrigin: 'context' as const }));
}

export function repeatCovers(tracks: Track[], day: number) {
  const covers = new Map<string, string>();
  for (const { artworkUrl: url } of tracks) {
    const key = url.split('?')[0].replace(/\d+x\d+(?=\.)/, '').replace(/\/[^/]+\.\w+$/, tail =>
      url.includes('ytimg.com') ? '' : tail);
    if (!covers.has(key)) covers.set(key, url);
  }
  const [first, second, ...rest] = [...covers.values()];
  const start = day % Math.max(1, rest.length);
  return [first, second, ...rest.slice(start), ...rest.slice(0, start)].filter(Boolean).slice(0, 6);
}
