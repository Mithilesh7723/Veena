import { CURATED_TRACKS } from '@/services/musicApi';
import { getHistory } from '@/services/offlineStorage';
import type { Track } from '@/types/music';

export async function getDynamicTopTracks(limit = 9): Promise<Track[]> {
  try {
    const history = await getHistory();
    const counts = new Map<string, { track: Track; count: number }>();
    history.forEach(h => {
      const existing = counts.get(h.trackId);
      const track: Track = {
        id: h.trackId,
        title: h.trackTitle,
        artist: h.artist,
        album: '',
        duration: h.durationPlayed || 0,
        artworkUrl: '',
        source: 'youtube' as const,
        dateAdded: h.startedAt,
      };
      if (existing) {
        existing.count += 1;
      } else {
        counts.set(h.trackId, { track, count: 1 });
      }
    });
    const sorted = [...counts.values()].sort((a, b) => b.count - a.count).slice(0, limit).map(e => e.track);
    if (sorted.length >= 1) return sorted;
  } catch {}
  // Fallback: Indian trending via JioSaavn search
  try {
    const res = await fetch('https://saavn.sumit.co/api/search/songs?query=bollywood+hits&limit=9');
    const data = await res.json();
    const items = data?.data?.results ?? [];
    const tracks: Track[] = items.map((item: any) => {
      const dl = Array.isArray(item.downloadUrl) ? item.downloadUrl : [];
      const best = dl.length ? dl[dl.length-1] : null;
      const imgArr = Array.isArray(item.image) ? item.image : [];
      const art = (imgArr.find((x:any)=>x.quality==='500x500') || imgArr[imgArr.length-1])?.url || '';
      return {
        id: `js_${item.id}`,
        title: item.name || 'Unknown',
        artist: item.artists?.primary?.[0]?.name || 'Unknown',
        album: item.album?.name || '',
        duration: Number(item.duration) || 0,
        artworkUrl: art,
        source: 'youtube' as const,
        streamUrl: best?.url,
      };
    }).filter((t: Track) => t.streamUrl);
    if (tracks.length) return tracks;
  } catch {}

  return CURATED_TRACKS.slice(0, limit).map(t => ({ ...t, source: 'lossless' as const, quality: 'lossless' as const, isLossless: true } as Track));
}
