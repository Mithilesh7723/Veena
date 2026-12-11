import {
  CURATED_TRACKS,
  buildTrack,
  saavnSearchAlbums,
  saavnSearchArtists,
  saavnGetRecommendations,
  type SaavnCollectionItem,
  type SaavnLaunchData,
} from '@/services/musicApi';
import { getSelectedMusicLanguages, saavnSearchSongs } from '@/services/saavnApi';
import { getHistory, getAllLikedTracks } from '@/services/offlineStorage';
import { computePersona } from '@/services/tasteEngine';
import type { Track } from '@/types/music';

export interface PersonalizedHeroItem {
  eyebrow: string;
  title: string;
  artist: string;
  description: string;
  artworkUrl: string;
  tracks: Track[];
  collection?: SaavnCollectionItem;
}

export interface PersonalizedHomeFeed {
  hasPersonalization: boolean;
  topArtists: string[];
  archetypeName: string;
  recommendedTracks: Track[];
  artistEssentials: Track[];
  forYouCollections: SaavnCollectionItem[];
  heroItems: PersonalizedHeroItem[];
}

const isWatermarkedEditorialArt = (url?: string) => !url || /\/editorial\/|saavn.*logo|default-|\/_i\//i.test(url);

const FEED_CACHE = new Map<string, { feed: PersonalizedHomeFeed; ts: number }>();
const FEED_TTL_MS = 4 * 60 * 1000;

const DAY_MS = 86_400_000;

export function localRotationDay(now = new Date()) {
  return Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / DAY_MS;
}

function selectArtistEssentials<T extends Pick<Track, 'id' | 'artist' | 'artistId' | 'artists'>>(
  songs: T[], artistName: string, artistId: string | undefined, day: number,
): T[] {
  const name = artistName.trim().normalize('NFKC').toLowerCase();
  const matches = new Map<string, T>();
  for (const song of songs) {
    const credits = song.artists ?? [];
    const names = [ ...credits.map(credit => credit.name), ...song.artist.split(',') ];
    const credited = (artistId && (song.artistId === artistId || credits.some(credit => credit.id === artistId))) ||
      names.some(credit => credit.trim().normalize('NFKC').toLowerCase() === name);
    if (credited && !matches.has(song.id)) matches.set(song.id, song);
  }
  const tracks = [...matches.values()];
  if (!tracks.length) return [];
  const offset = day % tracks.length;
  return [...tracks.slice(offset), ...tracks.slice(0, offset)].slice(0, 12);
}

export async function buildPersonalizedHomeFeed(
  launchData?: SaavnLaunchData | null
): Promise<PersonalizedHomeFeed> {
  try {
    const [history, liked] = await Promise.all([getHistory(150), getAllLikedTracks()]);

    // Build weighted artist & seed song scores from user history + Liked Songs
    const artistWeights = new Map<string, number>();
    const seedScores = new Map<string, number>();
    const likedArtistMap = new Map<string, Track>();

    const IGNORED_ARTISTS = new Set(['unknown', 'unknown artist', 'featured artist', 'device audio', 'local file', 'local storage', 'youtube audio', 'veena artist']);
    const isIgnoredArtist = (name: string) => !name || IGNORED_ARTISTS.has(name.toLowerCase());
    const isNonCatalogId = (id: string) => !id || id.startsWith('am_') || id.startsWith('yt_') || id.startsWith('local_') || id.startsWith('web_local_');

    for (const tr of liked) {
      const primary = (tr.artist || '').split(',')[0].trim();
      if (!isIgnoredArtist(primary)) {
        artistWeights.set(primary, (artistWeights.get(primary) || 0) + 2.8);
        if (!likedArtistMap.has(primary.toLowerCase())) likedArtistMap.set(primary.toLowerCase(), tr);
      }
      if (!isNonCatalogId(tr.id)) {
        seedScores.set(tr.id, (seedScores.get(tr.id) || 0) + 3.0);
      }
    }

    for (let i = 0; i < history.length; i++) {
      const h = history[i];
      const recencyBoost = Math.max(0.4, 1.5 - i * 0.02);
      const completionBoost = Math.max(0.2, Math.min(1.2, h.completionRatio || 0.6));
      const weight = recencyBoost * completionBoost;
      const primary = (h.artist || '').split(',')[0].trim();
      if (!isIgnoredArtist(primary)) {
        artistWeights.set(primary, (artistWeights.get(primary) || 0) + weight);
      }
      if (!isNonCatalogId(h.trackId)) {
        seedScores.set(h.trackId, (seedScores.get(h.trackId) || 0) + weight);
      }
    }

    const topArtists = [...artistWeights.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([name]) => name)
      .slice(0, 3);

    const topSeedIds = [...seedScores.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([id]) => id)
      .slice(0, 3);

    if (topArtists.length === 0 && topSeedIds.length === 0) {
      return {
        hasPersonalization: false,
        topArtists: [],
        archetypeName: 'Discover',
        recommendedTracks: [],
        artistEssentials: [],
        forYouCollections: [],
        heroItems: [],
      };
    }

    const persona = computePersona(history);
    const langs = getSelectedMusicLanguages().join(',');
    const day = localRotationDay();
    const cacheKey = `${day}:${langs}:${topArtists.join('|')}:${topSeedIds.join('|')}:${liked.length}`;
    const cached = FEED_CACHE.get(cacheKey);
    if (cached && Date.now() - cached.ts < FEED_TTL_MS) {
      return cached.feed;
    }

    // Fetch live personalized recommendations & artist albums/playlists in parallel
    const recoPromises = topSeedIds.slice(0, 2).map((id) =>
      saavnGetRecommendations(id, 'lossless').catch(() => [])
    );
    const albumPromises = topArtists.slice(0, 2).map((artist) =>
      saavnSearchAlbums(artist, 5).catch(() => [])
    );
    const artistSongPromise = topArtists[0]
      ? saavnSearchSongs(topArtists[0], 'lossless', 40).catch(() => [])
      : Promise.resolve([]);
    const artistInfoPromise = topArtists[0]
      ? saavnSearchArtists(topArtists[0], 2).catch(() => [])
      : Promise.resolve([]);

    const [recoLists, albumLists, artistSongs, artistProfiles] = await Promise.all([
      Promise.all(recoPromises),
      Promise.all(albumPromises),
      artistSongPromise,
      artistInfoPromise,
    ]);

    const artistName = topArtists[0] || '';
    const profile = artistProfiles.find(item => item.title.trim().toLowerCase() === artistName.toLowerCase());
    const essentials = artistName ? selectArtistEssentials(
      artistSongs, artistName, profile?.id.replace(/^art_/, ''), day,
    ) : [];
    const artistEssentials = await Promise.all(essentials.map(song => buildTrack(song, 'lossless')));

    const seenTrackIds = new Set<string>();
    const combinedResults = [...recoLists.flat(), ...artistSongs.slice(0, 8)];
    const recommendedTracks: Track[] = [];
    for (const r of combinedResults) {
      if (!r?.id || seenTrackIds.has(r.id)) continue;
      seenTrackIds.add(r.id);
      recommendedTracks.push(await buildTrack(r, 'lossless'));
      if (recommendedTracks.length >= 12) break;
    }

    // Backfill slightly from liked tracks or regional trending if needed
    for (const lt of liked) {
      if (recommendedTracks.length >= 12) break;
      if (!seenTrackIds.has(lt.id)) {
        seenTrackIds.add(lt.id);
        recommendedTracks.push(lt);
      }
    }
    if (launchData?.trendingSongs) {
      for (const s of launchData.trendingSongs) {
        if (recommendedTracks.length >= 12) break;
        if (!seenTrackIds.has(s.id)) {
          seenTrackIds.add(s.id);
          recommendedTracks.push(await buildTrack(s, 'lossless'));
        }
      }
    }

    const seenColIds = new Set<string>();
    const forYouCollections: SaavnCollectionItem[] = [];
    for (const col of [...albumLists.flat(), ...artistProfiles]) {
      if (!col?.id || seenColIds.has(col.id)) continue;
      if (isWatermarkedEditorialArt(col.artworkUrl)) continue;
      seenColIds.add(col.id);
      forYouCollections.push(col);
      if (forYouCollections.length >= 8) break;
    }

    // Build Personalized Hero Posters (distinct per user based on top artist, archetype mix & clean regional highlights)
    const heroItems: PersonalizedHeroItem[] = [];
    const primaryArtistName = topArtists[0] || '';

    const cleanPersonalAlbums = forYouCollections.filter((c) => c.type === 'album' && !isWatermarkedEditorialArt(c.artworkUrl));
    if (cleanPersonalAlbums.length > 0) {
      const topAlb = cleanPersonalAlbums[0];
      heroItems.push({
        eyebrow: primaryArtistName
          ? `VEENA PREMIERE · ${primaryArtistName.toUpperCase()}`
          : `STUDIO EDITION · ${persona.archetypeName.toUpperCase()}`,
        title: topAlb.title,
        artist: topAlb.subtitle || primaryArtistName || 'Featured Collection',
        description: primaryArtistName
          ? `A curated sequence centered around ${primaryArtistName} — warm dynamics and timeless studio cuts.`
          : `Mastered in studio clarity with rich acoustics and effortless flow.`,
        artworkUrl: topAlb.artworkUrl,
        tracks: [],
        collection: topAlb,
      });
    }

    if (recommendedTracks.length > 0) {
      const cleanMixTracks = recommendedTracks.filter((t) => !isWatermarkedEditorialArt(t.artworkUrl));
      const heroLead = cleanMixTracks[1] || cleanMixTracks[0] || recommendedTracks[0];
      if (heroLead && !isWatermarkedEditorialArt(heroLead.artworkUrl)) {
        const ordered = [heroLead, ...recommendedTracks.filter((t) => t.id !== heroLead.id)].slice(0, 15);
        heroItems.push({
          eyebrow: `HORIZON SESSION · ${persona.archetypeName.toUpperCase()}`,
          title: `${heroLead.artist.split(',')[0].trim()} & Late Night Cuts`,
          artist: ordered.slice(0, 3).map((t) => t.artist.split(',')[0].trim()).filter((v, i, a) => a.indexOf(v) === i).join(', '),
          description: `Signature tracks anchored by "${heroLead.title}" — handpicked for uninterrupted listening.`,
          artworkUrl: heroLead.artworkUrl,
          tracks: ordered,
        });
      }
    }

    if (cleanPersonalAlbums.length > 1) {
      const secondAlb = cleanPersonalAlbums[1];
      heroItems.push({
        eyebrow: topArtists[1]
          ? `ARTIST SPOTLIGHT · ${topArtists[1].toUpperCase()}`
          : 'VELVET ARCHIVE · HI-RES CUTS',
        title: secondAlb.title,
        artist: secondAlb.subtitle || topArtists[1] || 'Studio Collection',
        description: `Curated album selection built for deep listening and clean separation.`,
        artworkUrl: secondAlb.artworkUrl,
        tracks: [],
        collection: secondAlb,
      });
    }

    const feed: PersonalizedHomeFeed = {
      hasPersonalization: recommendedTracks.length > 0 || forYouCollections.length > 0,
      topArtists,
      archetypeName: persona.archetypeName,
      recommendedTracks,
      artistEssentials,
      forYouCollections,
      heroItems,
    };

    FEED_CACHE.set(cacheKey, { feed, ts: Date.now() });
    try {
      localStorage.setItem(`veena_personalized_v3_${langs}`, JSON.stringify(feed));
    } catch {}
    return feed;
  } catch {
    return {
      hasPersonalization: false,
      topArtists: [],
      archetypeName: 'Discover',
      recommendedTracks: [],
      artistEssentials: [],
      forYouCollections: [],
      heroItems: [],
    };
  }
}

export async function getDynamicTopTracks(limit = 9): Promise<Track[]> {
  try {
    const [history, liked] = await Promise.all([getHistory(), getAllLikedTracks()]);
    const likedById = new Map<string, Track>();
    for (const tr of liked) {
      if (tr?.id) likedById.set(tr.id, tr);
    }
    const counts = new Map<string, { track: Track; count: number }>();
    history.forEach((h) => {
      const hydrated = likedById.get(h.trackId);
      if (!hydrated?.artworkUrl) return;
      const existing = counts.get(h.trackId);
      if (existing) {
        existing.count += 1;
      } else {
        counts.set(h.trackId, { track: hydrated, count: 1 });
      }
    });
    const sorted = [...counts.values()].sort((a, b) => b.count - a.count).slice(0, limit).map((e) => e.track);
    if (sorted.length >= 1) return sorted;
    if (liked.length >= 1) return liked.filter((t) => !!t.artworkUrl).slice(0, limit);
  } catch {}
  return CURATED_TRACKS.filter((t) => !!t.artworkUrl).slice(0, limit).map((t) => ({
    ...t,
    source: 'lossless' as const,
    quality: 'lossless' as const,
    isLossless: true,
  } as Track));
}
