import { distinctRecordings } from './recordingIdentity';
import { buildListeningTaste, rankDiscovery, feedLanguageAllowed, normalizeMusicLabel, radioCompatibility } from '@/services/musicRelevance';
import {
  buildSearchDedupKey,
  buildTrack,
  saavnSearchAlbums,
  saavnSearchArtists,
  saavnGetRecommendations,
  type SaavnCollectionItem,
  type SaavnLaunchData,
} from '@/services/musicApi';
import { getSaavnLanguageCookieHeader, getSelectedMusicLanguages, saavnSearchSongs } from '@/services/saavnApi';
import { getHistory, getAllLikedTracks, getAllOfflineTracks } from '@/services/offlineStorage';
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

export async function loadListeningTaste() {
  const [history, liked] = await Promise.all([getHistory(150), getAllLikedTracks()]).catch(() => [[], []] as const);
  return buildListeningTaste([...history], [...liked], getSaavnLanguageCookieHeader().split(','));
}

export function rankLaunchFeed(
  launch: SaavnLaunchData, taste: Awaited<ReturnType<typeof loadListeningTaste>>, recentExposure?: ReadonlyMap<string, number>,
) {
  return {
    ...launch,
    albums: rankDiscovery(launch.albums, taste, recentExposure),
    playlists: rankDiscovery(launch.playlists, taste, recentExposure),
    trending: rankDiscovery(launch.trending, taste, recentExposure),
    trendingSongs: rankDiscovery(launch.trendingSongs, taste, recentExposure),
  };
}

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
  launchData?: SaavnLaunchData | null,
  { rotation = 0, forceRefresh = false, signal, recentArtists = [], recentExposure }: {
    rotation?: number; forceRefresh?: boolean; signal?: AbortSignal;
    recentArtists?: readonly string[]; recentExposure?: ReadonlyMap<string, number>;
  } = {},
): Promise<PersonalizedHomeFeed> {
  try {
    const langs = getSelectedMusicLanguages().join(',');
    const allowed = getSaavnLanguageCookieHeader().split(',');
    const [history, liked] = await Promise.all([getHistory(250), getAllLikedTracks()]);
    const taste = buildListeningTaste(history, liked, allowed);
    taste.window += rotation;

    // Build weighted artist & seed song scores from user history + Liked Songs
    const artistWeights = new Map<string, number>();
    const seedScores = new Map<string, number>();

    const IGNORED_ARTISTS = new Set(['unknown', 'unknown artist', 'featured artist', 'device audio', 'local file', 'local storage', 'youtube audio', 'veena artist']);
    const isIgnoredArtist = (name: string) => !name || IGNORED_ARTISTS.has(name.toLowerCase());
    const isNonCatalogId = (id: string) => !id || id.startsWith('am_') || id.startsWith('yt_') || id.startsWith('local_') || id.startsWith('web_local_');

    for (const tr of liked) {
      if (!feedLanguageAllowed(tr, taste)) continue;
      const primary = (tr.artist || '').split(',')[0].trim();
      if (!isIgnoredArtist(primary)) {
        artistWeights.set(primary, (artistWeights.get(primary) || 0) + 2.8);
      }
      if (!isNonCatalogId(tr.id)) {
        seedScores.set(tr.id, (seedScores.get(tr.id) || 0) + 3.0);
      }
    }

    for (let i = 0; i < history.length; i++) {
      const h = history[i];
      const recencyBoost = Math.exp(-Math.max(0, Date.now() - h.startedAt) / (28 * DAY_MS));
      if (h.track && !feedLanguageAllowed(h.track, taste)) continue;
      const completionBoost = h.durationPlayed >= 10 ? h.completionRatio : -0.18;
      const weight = recencyBoost * completionBoost * (h.track?.queueOrigin === 'autoplay' ? 0.35 : 1);
      const primary = (h.artist || '').split(',')[0].trim();
      if (!isIgnoredArtist(primary)) {
        artistWeights.set(primary, (artistWeights.get(primary) || 0) + weight);
      }
      if (!isNonCatalogId(h.trackId)) {
        seedScores.set(h.trackId, (seedScores.get(h.trackId) || 0) + weight);
      }
    }

    const rankedArtists = [...artistWeights.entries()]
      .filter(([, score]) => score > 0)
      .sort((a, b) => b[1] - a[1])
      .map(([name]) => name)
      .slice(0, 5);

    const spotlightOffset = rankedArtists.length ? localRotationDay() % rankedArtists.length : 0;
    const catalogSongs = rankDiscovery(launchData?.trendingSongs ?? [], taste, recentExposure);
    const artistPool = new Map<string, string>();
    const recentKeys = recentArtists.map(normalizeMusicLabel);
    const familiarArtists = recentKeys.length ? rankedArtists :
      [...rankedArtists.slice(spotlightOffset), ...rankedArtists.slice(0, spotlightOffset)];
    for (const artist of [...familiarArtists, ...catalogSongs.map(song => song.artist.split(',')[0].trim())]) {
      if (isIgnoredArtist(artist)) continue;
      const key = normalizeMusicLabel(artist);
      if (key && !artistPool.has(key)) artistPool.set(key, artist);
      if (artistPool.size >= 5) break;
    }
    // Pick the highest-ranked eligible artist the listener has not just seen.
    const timeSinceFeatured = (key: string) => {
      const position = recentKeys.indexOf(key);
      return position < 0 ? recentKeys.length : position;
    };
    const candidates = [...artistPool.entries()]
      .sort(([a], [b]) => timeSinceFeatured(b) - timeSinceFeatured(a))
      .map(([, artist]) => artist);

    const topSeedIds = [...seedScores.entries()]
      .filter(([, score]) => score > 0)
      .sort((a, b) => b[1] - a[1])
      .map(([id]) => id)
      .slice(0, 3);

    if (candidates.length === 0 && topSeedIds.length === 0) {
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
    const day = localRotationDay();
    const cacheKey = JSON.stringify([taste.window, langs, candidates, recentArtists, recentExposure && [...recentExposure],
      topSeedIds, liked.map(track => track.id),
      history.slice(0, 12).map(h => [h.startedAt, h.durationPlayed]), launchData?.trendingSongs.map(track => track.id)]);
    const cached = FEED_CACHE.get(cacheKey);
    if (!forceRefresh && cached && Date.now() - cached.ts < FEED_TTL_MS) {
      return cached.feed;
    }

    // Fetch live personalized recommendations & artist albums/playlists in parallel
    const recoPromises = topSeedIds.slice(0, 2).map((id) =>
      saavnGetRecommendations(id, 'lossless', signal).catch(() => [])
    );
    const albumPromises = candidates.slice(0, 2).map((artist) =>
      saavnSearchAlbums(artist, 5, signal).catch(() => [])
    );
    const spotlightCandidates = candidates.slice(0, recentKeys.length ? 2 : 1);
    const artistSongPromises = spotlightCandidates.map(artist =>
      saavnSearchSongs(artist, 'lossless', 40, signal).catch(() => []));
    const artistInfoPromises = spotlightCandidates.map(artist =>
      saavnSearchArtists(artist, 2, signal).catch(() => []));

    const [recoLists, albumLists, songLists, profileLists] = await Promise.all([
      Promise.all(recoPromises),
      Promise.all(albumPromises),
      Promise.all(artistSongPromises),
      Promise.all(artistInfoPromises),
    ]);

    const artistProfiles = profileLists.flat();
    const spotlight = candidates.map((artist, index) => {
      const profile = artistProfiles.find(item => normalizeMusicLabel(item.title) === normalizeMusicLabel(artist));
      const songs = [...(songLists[index] ?? []).filter(song => feedLanguageAllowed(song, taste)), ...catalogSongs];
      const tracks = selectArtistEssentials(songs, artist, profile?.id.replace(/^art_/, ''), day + rotation);
      return { artist, tracks: distinctRecordings(tracks) };
    }).find(feature => feature.tracks.length);
    const topArtists = spotlight
      ? [spotlight.artist, ...candidates.filter(artist => artist !== spotlight.artist)].slice(0, 3)
      : candidates.slice(0, 3);
    const artistEssentials = await Promise.all((spotlight?.tracks ?? []).map(song => buildTrack(song, 'lossless')));

    const seenRecordings = new Set<string>();
    const rankedSongs = rankDiscovery([
      ...recoLists.flat(), ...songLists.flatMap(songs => songs.slice(0, 12)), ...catalogSongs,
    ], taste, recentExposure).filter(song => {
      const recording = buildSearchDedupKey(song);
      if (seenRecordings.has(recording)) return false;
      seenRecordings.add(recording);
      return true;
    });
    const recommendedTracks = await Promise.all(rankedSongs.slice(0, 12).map(song => buildTrack(song, 'lossless')));

    const seenColIds = new Set<string>();
    const forYouCollections: SaavnCollectionItem[] = [];
    for (const col of rankDiscovery([...albumLists.flat(), ...artistProfiles], taste, recentExposure)) {
      if (!col?.id || seenColIds.has(col.id)) continue;
      if (isWatermarkedEditorialArt(col.artworkUrl)) continue;
      seenColIds.add(col.id);
      forYouCollections.push(col);
      if (forYouCollections.length >= 8) break;
    }

    // Build Personalized Hero Posters (distinct per user based on top artist, archetype mix & clean regional highlights)
    const heroItems: PersonalizedHeroItem[] = [];
    const primaryArtistName = topArtists[0] || '';

    const recentlyPlayed = new Set(history.filter(session => Date.now() - session.startedAt < 7 * DAY_MS)
      .map(session => normalizeMusicLabel(session.trackTitle)));
    const rediscovery = history.filter(session =>
      Date.now() - session.startedAt >= 14 * DAY_MS && session.completionRatio >= 0.75 &&
      session.track && session.track.source !== 'local' && !isWatermarkedEditorialArt(session.track.artworkUrl) &&
      !recentlyPlayed.has(normalizeMusicLabel(session.trackTitle))
    ).flatMap(session => session.track ? [session.track] : []);
    const rediscovered = rankDiscovery(rediscovery, taste, recentExposure)[0];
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
      const heroLead = cleanMixTracks[0];
      if (heroLead && !isWatermarkedEditorialArt(heroLead.artworkUrl)) {
        const compatible = recommendedTracks.filter(track => track.id !== heroLead.id && radioCompatibility(heroLead, track) > 0);
        const ordered = [heroLead, ...compatible].slice(0, 15);
        heroItems.push({
          eyebrow: `HORIZON SESSION · ${persona.archetypeName.toUpperCase()}`,
          title: `${heroLead.artist.split(',')[0].trim()} & More`,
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

    if (rediscovered) {
      heroItems.push({
        eyebrow: 'REDISCOVER',
        title: rediscovered.title,
        artist: rediscovered.artist,
        description: 'From your listening history.',
        artworkUrl: rediscovered.artworkUrl,
        tracks: [rediscovered],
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

    if (signal?.aborted) return feed;
    if (FEED_CACHE.size >= 12) {
      const oldest = FEED_CACHE.keys().next().value;
      if (oldest) FEED_CACHE.delete(oldest);
    }
    FEED_CACHE.set(cacheKey, { feed, ts: Date.now() });
    try {
      localStorage.setItem(`veena_personalized_v4_${langs}`, JSON.stringify(feed));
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

export async function getRecentlyPlayed(limit = 500): Promise<Track[]> {
  const [history, liked, offline] = await Promise.all([getHistory(), getAllLikedTracks(), getAllOfflineTracks()]);
  const available = new Map([...liked, ...offline].map(track => [track.id, track]));
  const seen = new Set<string>();
  const sessions = history.filter(session => {
    const key = buildSearchDedupKey({ title: session.trackTitle, artist: session.artist });
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, limit);
  const tracks = sessions.map(session => {
    const saved = available.get(session.trackId) ?? session.track;
    if (saved) return saved;
    const youtube = session.trackId.startsWith('yt_');
    const source = youtube ? 'youtube' : 'lossless';
    if (!youtube && !session.trackId.startsWith('js_')) return undefined;
    return {
      id: session.trackId, title: session.trackTitle, artist: session.artist,
      album: '', artworkUrl: '', duration: session.completionRatio > 0
        ? Math.round(session.durationPlayed / session.completionRatio) : 0,
      quality: session.quality, source, ytVideoId: youtube ? session.trackId.slice(3) : undefined,
    } satisfies Track;
  });
  return tracks.filter((track): track is Track => Boolean(track));
}
