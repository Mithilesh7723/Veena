import AssistantButton from './AssistantButton';
import { onRepeat, repeatCovers } from '@/services/onRepeat';
import { getHistory } from '@/services/offlineStorage';
import './repeatCollage.css';
import { distinctRecordings, sameRecording } from '@/services/recordingIdentity';
import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import {
  Play, Pause, ChevronRight, Heart, Volume2,
  Disc3, Radio, MoreHorizontal, Flame, Loader2, ArrowDown, X,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { orderMix } from '@/services/mixOrder';
import type { Track, AudioQuality } from '@/types/music';
import { registerBackHandler } from '@/services/backHandler';
import { hapticMedium, hapticSelection } from '@/services/haptics';
import {
  CURATED_TRACKS,
  APPLE_CATEGORIES,
  artistSearchKey as normalizeArtistName,
  searchInnerTube,
  saavnGetLaunchData,
  saavnGetArtistDetails,
  saavnSearchArtists,
  saavnGetAlbumDetails,
  saavnGetPlaylistDetails,
  expandSparseCollectionDetails,
  buildTrack,
  type SaavnCollectionItem,
  type SaavnLaunchData,
} from '@/services/musicApi';
import { getSelectedMusicLanguages, isSaavnPlaceholderImage, saavnSearchSongs, upgradeSaavnImage, VEENA_DEFAULT_ARTWORK } from '@/services/saavnApi';
import {
  buildPersonalizedHomeFeed,
  localRotationDay,
  getRecentlyPlayed,
  type PersonalizedHomeFeed,
  loadListeningTaste,
  rankLaunchFeed,
} from '@/services/recommendationEngine';
import { radioCompatibility, recommendationWindow } from '@/services/musicRelevance';
import DiscCascadeCarousel, { type DiscCascadeItem } from '@/components/ui/disc-cascade-carousel';
import { CachedImage } from './ui/CachedImage';
import MusicalWaves from '@/components/ui/MusicalWaves';
import MarqueeText from '@/components/ui/MarqueeText';
import CollectionDetailModal from './CollectionDetailModal';

const normalizeAlbumName = (name: string) => normalizeArtistName(name)
  .replace(/\s*\((?:original )?(?:motion picture )?soundtrack\)\s*$/, '').trim();
const isFeatureArtwork = (url?: string): url is string => !!url &&
  !isSaavnPlaceholderImage(url) &&
  !url.endsWith(VEENA_DEFAULT_ARTWORK) &&
  !url.endsWith('/artwork/listen-now.webp') &&
  !/\/editorial\/|saavn.*logo/i.test(url);
const coverSizes = (url: string) => [upgradeSaavnImage(url), upgradeSaavnImage(url, 'thumb'), url];
function preloadCover(url: string, signal: AbortSignal): Promise<boolean> {
  return new Promise(resolve => {
    const image = new Image();
    const finish = (ok: boolean) => {
      clearTimeout(timer);
      signal.removeEventListener('abort', cancel);
      image.onload = image.onerror = null;
      resolve(ok);
    };
    const cancel = () => finish(false);
    const timer = window.setTimeout(cancel, 4500);
    signal.addEventListener('abort', cancel, { once: true });
    image.onerror = cancel;
    image.onload = () => finish(image.naturalWidth > 1 && image.naturalHeight > 1);
    image.src = url;
  });
}

const HOME_PULL_THRESHOLD = 136;
const HOME_REFRESH_OFFSET = 48;
const RECENT_HOME_PENALTIES = [2, 0.9, 0.45];

type HomeExposure = { ids: string[]; artist?: string };

function RecentlyPlayedDialog({ tracks, currentTrackId, onPlay, onClose, title = 'Recently Played' }: {
  title?: string;
  tracks: Track[];
  currentTrackId?: string;
  onPlay: (track: Track) => void;
  onClose: () => void;
}) {
  const dialogRef = React.useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = dialogRef.current;
    dialog?.showModal();
    const unregister = registerBackHandler(() => {
      onClose();
      return true;
    }, 320);
    return () => {
      if (dialog?.open) dialog.close();
      unregister();
    };
  }, [onClose]);

  return createPortal(
    <dialog ref={dialogRef} aria-labelledby="recently-played-title"
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}
      className="m-auto w-[calc(100%-2rem)] max-w-xl rounded-3xl border border-white/10 bg-[#101014] p-0 text-white shadow-2xl backdrop:bg-black/75"
    >
      <div className="flex max-h-[min(82vh,44rem)] flex-col">
        <div className="flex items-center justify-between gap-4 border-b border-white/10 px-5 py-4">
          <h2 id="recently-played-title" className="text-lg font-bold">{title}</h2>
          <button type="button" onClick={onClose} aria-label={`Close ${title}`} className="rounded-full bg-white/5 p-2.5 text-white/70 hover:text-white">
            <X size={18} />
          </button>
        </div>
        <div className="min-h-0 overflow-y-auto overscroll-contain p-3">
          {tracks.map((track) => (
            <button key={track.id} type="button" onClick={() => onPlay(track)}
              className="flex w-full items-center gap-3 rounded-xl p-2 text-left hover:bg-white/5"
              aria-current={track.id === currentTrackId ? 'true' : undefined}>
              <CachedImage src={track.artworkUrl} alt="" className="h-10 w-10 shrink-0 rounded-lg object-cover" />
              <span className="min-w-0 flex-1">
                <span className={cn('block truncate text-sm font-semibold', track.id === currentTrackId && 'text-[#FA2D48]')}>{track.title}</span>
                <span className="block truncate text-xs text-white/55">{track.artist}</span>
              </span>
              <Play size={16} className="shrink-0 text-white/50" />
            </button>
          ))}
        </div>
      </div>
    </dialog>,
    document.body,
  );
}

interface OgVinylCrate {
  id: string;
  title: string;
  curator: string;
  sideA: string;
  src: string;
  queries: string[];
}

const OG_INDIAN_VINYL_CRATES: OgVinylCrate[] = [
  {
    id: 'og-70s-golden-era',
    title: '70s Golden Era',
    curator: 'Kishore Kumar · Lata Mangeshkar · Mukesh',
    sideA: 'Analog 70s Evergreen',
    src: 'https://images.unsplash.com/photo-1461784121038-f088ca1e7714?w=1000&h=1000&fit=crop&q=90',
    queries: ['70s Bollywood evergreen hits', 'Kishore Kumar Lata Mangeshkar 70s hits'],
  },
  {
    id: 'og-80s-chai-tapri',
    title: '80s Chai Tapri',
    curator: 'RD Burman · Bappi Lahiri · Asha Bhosle',
    sideA: 'Cutting Chai Retro',
    src: 'https://images.unsplash.com/photo-1561336313-0bd5e0b27ec8?w=1000&h=1000&fit=crop&q=90',
    queries: ['RD Burman 80s hits', 'Bappi Lahiri Asha Bhosle 80s retro'],
  },
  {
    id: 'og-90s-barber-shop',
    title: '90s Barber Shop',
    curator: 'Kumar Sanu · Udit Narayan · Alka Yagnik',
    sideA: '90s Cut & Shave Classics',
    src: 'https://images.unsplash.com/photo-1585747860715-2ba37e788b70?w=1000&h=1000&fit=crop&q=90',
    queries: ['Kumar Sanu 90s hits', 'Udit Narayan Alka Yagnik 90s hits'],
  },
  {
    id: 'og-2000s-bollywood-gold',
    title: '2000s Bollywood Gold',
    curator: 'Sonu Nigam · Shreya Ghoshal · KK · Atif',
    sideA: '2000s Stereo Classics',
    src: 'https://images.unsplash.com/photo-1470225620780-dba8ba36b745?w=1000&h=1000&fit=crop&q=90',
    queries: ['2000s Bollywood romantic hits KK Sonu Nigam', 'Atif Aslam Shreya Ghoshal 2000s hits'],
  },
  {
    id: 'og-night-bus-highway',
    title: 'Night Bus & Highway',
    curator: 'Kishore · Rafi · 90s Sadabahar',
    sideA: 'Midnight Highway Shift',
    src: 'https://images.unsplash.com/photo-1544620347-c4fd4a3d5957?w=1000&h=1000&fit=crop&q=90',
    queries: ['Kishore Kumar Rafi sadabahar hits', '90s Bollywood sadabahar night drive'],
  },
  {
    id: 'og-truckers-punjabi-dhaba',
    title: "Trucker's Punjabi Dhaba",
    curator: 'Gurdas Maan · Daler Mehndi · Desi Bhangra',
    sideA: 'GT Road Full Volume',
    src: 'https://images.unsplash.com/photo-1511671782779-c97d3d27a1d4?w=1000&h=1000&fit=crop&q=90',
    queries: ['Daler Mehndi Gurdas Maan Punjabi hits', '2000s Punjabi bhangra dhaba hits'],
  },
  {
    id: 'og-late-night-ghazal-sufi',
    title: 'Late Night Ghazal & Sufi',
    curator: 'Jagjit Singh · Nusrat Fateh Ali Khan · Rahat',
    sideA: 'Midnight Mehfil',
    src: 'https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=1000&h=1000&fit=crop&q=90',
    queries: ['Jagjit Singh best ghazals', 'Nusrat Fateh Ali Khan Rahat Sufi hits'],
  },
];

// Curated 3D Vinyl Collection for Apple Music Showcase
const VINYL_PRESENTS: Array<DiscCascadeItem & { tracks: Track[] }> = [
  {
    title: 'Midnight Neon Pop',
    src: 'https://images.unsplash.com/photo-1614613535308-eb5fbd3d2c17?w=1000&h=1000&fit=crop&q=90',
    label: '',
    fine: '',
    credits: [
      { label: 'Curator', value: 'Veena Acoustic Pop' },
      { label: 'Tracks', value: '25 Songs' },
      { label: 'Side A', value: 'Blinding Lights — The Weeknd' },
      { label: 'Side B', value: 'Save Your Tears — The Weeknd' },
    ],
    reviews: [
      { source: 'Veena', quote: 'Nocturnal synth anthems and driving electronic pop.', stars: 5 },
      { source: 'Rolling Stone', quote: 'The pulse of modern night driving.', stars: 5 },
    ],
    tracks: CURATED_TRACKS.filter(t => t.artist.includes('The Weeknd') || t.title.includes('Blinding') || t.artist.includes('Dua Lipa')).map(t => ({
      ...t,
      source: 'lossless' as const,
      quality: 'lossless' as const,
      isLossless: true,
    } as Track)),
  },
  {
    title: 'The Eras & Acoustic Poetry',
    src: 'https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=1000&h=1000&fit=crop&q=90',
    label: '',
    fine: '',
    credits: [
      { label: 'Curator', value: 'Veena Studio Hits' },
      { label: 'Tracks', value: '30 Songs' },
      { label: 'Side A', value: 'Cruel Summer — Taylor Swift' },
      { label: 'Side B', value: 'Fortnight — Taylor Swift feat. Post Malone' },
    ],
    reviews: [
      { source: 'Veena', quote: 'Intimate storytelling and career-defining pop poetry.', stars: 5 },
      { source: 'Variety', quote: 'Peerless acoustic warmth and immaculate melodies.', stars: 5 },
    ],
    tracks: CURATED_TRACKS.filter(t => t.artist.includes('Taylor Swift')).map(t => ({
      ...t,
      source: 'lossless' as const,
      quality: 'lossless' as const,
      isLossless: true,
    } as Track)),
  },
  {
    title: 'West Coast & Rap Legacy',
    src: 'https://images.unsplash.com/photo-1508700115892-45ecd05ae2ad?w=1000&h=1000&fit=crop&q=90',
    label: '',
    fine: '',
    credits: [
      { label: 'Curator', value: 'Veena Urban Beats' },
      { label: 'Tracks', value: '28 Songs' },
      { label: 'Side A', value: 'Not Like Us — Kendrick Lamar' },
      { label: 'Side B', value: 'luther — Kendrick Lamar & SZA' },
    ],
    reviews: [
      { source: 'Veena', quote: 'Unapologetic West Coast authority and heavyweight production.', stars: 5 },
      { source: 'The Needle Drop', quote: 'Generational energy and analog master punch.', stars: 5 },
    ],
    tracks: CURATED_TRACKS.filter(t => t.artist.includes('Kendrick Lamar') || t.artist.includes('SZA')).map(t => ({
      ...t,
      source: 'lossless' as const,
      quality: 'lossless' as const,
      isLossless: true,
    } as Track)),
  },
  {
    title: 'French Touch & Analog Disco',
    src: 'https://images.unsplash.com/photo-1507838153414-b4b713384a76?w=1000&h=1000&fit=crop&q=90',
    label: '',
    fine: '',
    credits: [
      { label: 'Curator', value: 'Veena Electronic' },
      { label: 'Tracks', value: '22 Songs' },
      { label: 'Side A', value: 'Get Lucky — Daft Punk feat. Pharrell' },
      { label: 'Side B', value: 'Instant Crush — Daft Punk' },
    ],
    reviews: [
      { source: 'Veena', quote: 'Pure tape saturation, vocoders, and vintage electro-funk groove.', stars: 5 },
      { source: 'Sound On Sound', quote: 'The gold standard of studio engineering.', stars: 5 },
    ],
    tracks: CURATED_TRACKS.filter(t => t.artist.includes('Daft Punk') || t.title.includes('Starboy')).map(t => ({
      ...t,
      source: 'lossless' as const,
      quality: 'lossless' as const,
      isLossless: true,
    } as Track)),
  },
  {
    title: 'Alt-Pop Shadows & Melancholy',
    src: 'https://images.unsplash.com/photo-1493225457124-a3eb161ffa5f?w=1000&h=1000&fit=crop&q=90',
    label: '',
    fine: '',
    credits: [
      { label: 'Curator', value: 'Veena Alternative' },
      { label: 'Tracks', value: '20 Songs' },
      { label: 'Side A', value: 'BIRDS OF A FEATHER — Billie Eilish' },
      { label: 'Side B', value: 'LUNCH — Billie Eilish' },
    ],
    reviews: [
      { source: 'Veena', quote: 'Whispered sub-bass, nocturnal textures, and raw vocal intimacy.', stars: 5 },
      { source: 'Stereogum', quote: 'Breathtaking sonic dynamics.', stars: 5 },
    ],
    tracks: CURATED_TRACKS.filter(t => t.artist.includes('Billie Eilish') || t.artist.includes('SZA')).map(t => ({
      ...t,
      source: 'lossless' as const,
      quality: 'lossless' as const,
      isLossless: true,
    } as Track)),
  },
  {
    title: 'Future Club & Studio Masters',
    src: 'https://images.unsplash.com/photo-1470225620780-dba8ba36b745?w=1000&h=1000&fit=crop&q=90',
    label: '',
    fine: '',
    credits: [
      { label: 'Curator', value: 'Veena Club' },
      { label: 'Tracks', value: '24 Songs' },
      { label: 'Side A', value: 'Levitating — Dua Lipa' },
      { label: 'Side B', value: "Don't Start Now — Dua Lipa" },
    ],
    reviews: [
      { source: 'Veena', quote: 'Four-on-the-floor euphoria and disco basslines in Lossless audio.', stars: 5 },
      { source: 'Clash', quote: 'Peak-time energy rendered with pristine precision.', stars: 5 },
    ],
    tracks: CURATED_TRACKS.filter(t => t.artist.includes('Dua Lipa')).map(t => ({
      ...t,
      source: 'lossless' as const,
      quality: 'lossless' as const,
      isLossless: true,
    } as Track)),
  },
];

interface HomeExploreProps {
  onPlayTrack: (track: Track) => void;
  onPlayAlbum: (tracks: Track[], title: string, artworkUrl?: string) => void;
  onAddToQueue?: (track: Track) => void;
  onAddToLiked?: (track: Track, addOnly?: boolean) => void;
  onNavigateTab: (
    tab: 'home' | 'browse' | 'library' | 'search',
    opts?: { searchQuery?: string; browseFilter?: 'all' | 'charts' | 'playlists' | 'new' | 'radio' }
  ) => void;
  currentTrackId?: string;
  isPlaying?: boolean;
  quality?: AudioQuality;
  likedIds?: Set<string>;
}

export default function HomeExplore({
  onPlayTrack,
  onPlayAlbum,
  onNavigateTab,
  currentTrackId,
  isPlaying,
  quality = 'lossless',
  likedIds: propLikedIds,
  onAddToQueue,
  onAddToLiked,
}: HomeExploreProps) {
  const [menuTrack, setMenuTrack] = React.useState<Track | null>(null);
  const [recentTracks, setRecentTracks] = useState<Track[]>([]);
  const [repeatHistory, setRepeatHistory] = useState<Awaited<ReturnType<typeof getHistory>>>([]);
  const [repeatList, setRepeatList] = useState<Track[] | null>(null);
  const closeRepeat = React.useCallback(() => setRepeatList(null), []);
  const [repeatDay, setRepeatDay] = useState(() => localRotationDay());
  useEffect(() => {
    const timer = window.setInterval(() => setRepeatDay(localRotationDay()), 60000);
    return () => clearInterval(timer);
  }, []);
  const [showHistory, setShowHistory] = useState(false);
  const closeHistory = React.useCallback(() => setShowHistory(false), []);
  const recentRequest = React.useRef(0);
  const refreshHistory = React.useCallback(() => {
    const request = ++recentRequest.current;
    void getHistory(1000).then(rows => {
      if (request === recentRequest.current) setRepeatHistory(rows);
    }).catch(() => {});
    void getRecentlyPlayed(30).then(tracks => {
      if (request === recentRequest.current) setRecentTracks(tracks);
    }).catch(() => {});
  }, []);
  useEffect(() => {
    refreshHistory();
    window.addEventListener('veena_taste_updated', refreshHistory);
    return () => {
      recentRequest.current++;
      window.removeEventListener('veena_taste_updated', refreshHistory);
    };
  }, [refreshHistory]);
  const [launchData, setLaunchData] = useState<SaavnLaunchData | null>(() => {
    try {
      const langs = getSelectedMusicLanguages().join(',');
      const cached = localStorage.getItem(`veena_launch_${langs}`);
      return cached ? JSON.parse(cached) : null;
    } catch {
      return null;
    }
  });
  const [feedLoading, setFeedLoading] = useState(true);
  const [personalizedFeed, setPersonalizedFeed] = useState<PersonalizedHomeFeed | null>(() => {
    try {
      const langs = getSelectedMusicLanguages().join(',');
      for (const version of [4, 3]) {
        const cached = localStorage.getItem(`veena_personalized_v${version}_${langs}`);
        const feed: PersonalizedHomeFeed | null = cached ? JSON.parse(cached) : null;
        if (feed?.hasPersonalization) return feed;
      }
      return null;
    } catch {
      return null;
    }
  });
  const essentials = React.useMemo(() => distinctRecordings(personalizedFeed?.artistEssentials ?? []), [personalizedFeed]);
  const essentialsTitle = essentials.length ? `${personalizedFeed?.topArtists[0]} Essentials` : '';
  const [openCollection, setOpenCollection] = useState<SaavnCollectionItem | null>(null);
  const [refreshStatus, setRefreshStatus] = useState<'idle' | 'refreshing' | 'error'>('idle');
  const refreshHome = React.useRef<(() => void) | null>(null);
  const homeScroll = React.useRef<HTMLDivElement>(null);
  const homeFeed = React.useRef<HTMLDivElement>(null);
  const pullHint = React.useRef<HTMLSpanElement>(null);
  const signatureShelf = React.useRef<HTMLDivElement>(null);
  const visibleHeroKey = React.useRef<string | null>(null);
  const visibleExposure = React.useRef<HomeExposure>({ ids: [] });
  const [activeHeroKey, setActiveHeroKey] = useState<string | null>(null);

  useEffect(() => {
    let controller: AbortController | undefined;
    let manuallyRefreshing = false;
    let refreshRotation = 0;
    let recentBatches: HomeExposure[] = [];
    let lastWindow = recommendationWindow();
    const loadFeed = async (mode: 'automatic' | 'manual' | 'languages' = 'automatic') => {
      if (manuallyRefreshing && mode !== 'languages') return;
      controller?.abort();
      controller = new AbortController();
      const { signal } = controller;
      const manual = mode === 'manual';
      manuallyRefreshing = manual;
      const rotation = refreshRotation + Number(manual);
      const batches = manual ? [visibleExposure.current, ...recentBatches].slice(0, RECENT_HOME_PENALTIES.length) : recentBatches;
      const recentExposure = new Map<string, number>();
      batches.forEach(({ ids }, index) => {
        for (const id of ids) {
          if (!recentExposure.has(id)) recentExposure.set(id, RECENT_HOME_PENALTIES[index]);
        }
      });
      const recentArtists = batches.flatMap(({ artist }) => artist ? [artist] : []);
      const langs = getSelectedMusicLanguages().join(',');
      if (manual) {
        setRefreshStatus('refreshing');
        refreshHistory();
      }
      try {
        const taste = await loadListeningTaste();
        if (signal.aborted) return;
        const launch = await saavnGetLaunchData('high', [...taste.allowed].join(','), { forceRefresh: manual, signal });
        if (signal.aborted) return;
        if (manual && (!launch || ![launch.albums, launch.playlists, launch.trending, launch.trendingSongs].some(items => items.length))) {
          setRefreshStatus('error');
          return;
        }
        let availableLaunch = launch;
        try {
          if (launch) localStorage.setItem(`veena_launch_${langs}`, JSON.stringify(launch));
          else {
            const cached = localStorage.getItem(`veena_launch_${langs}`);
            if (cached) availableLaunch = JSON.parse(cached);
          }
        } catch {}
        const rankedLaunch = availableLaunch && rankLaunchFeed(
          availableLaunch, { ...taste, window: taste.window + rotation }, recentExposure,
        );
        if (!manual && rankedLaunch) setLaunchData(rankedLaunch);
        const personal = await buildPersonalizedHomeFeed(availableLaunch, {
          forceRefresh: manual, rotation, signal, recentArtists, recentExposure,
        });
        if (signal.aborted) return;
        if (manual) {
          refreshRotation = rotation;
          recentBatches = batches;
          setActiveHeroKey(visibleHeroKey.current);
          if (rankedLaunch) setLaunchData(rankedLaunch);
          if (signatureShelf.current) signatureShelf.current.scrollLeft = 0;
          setRefreshStatus('idle');
        }
        if (personal.hasPersonalization) setPersonalizedFeed(personal);
      } catch {
        if (manual && !signal.aborted) setRefreshStatus('error');
      } finally {
        if (!signal.aborted) {
          manuallyRefreshing = false;
          setFeedLoading(false);
        }
      }
    };
    void loadFeed();
    refreshHome.current = () => void loadFeed('manual');
    const onRefresh = (event: Event) => {
      const progress = (event as CustomEvent<{ provisional?: boolean }>).detail;
      if (!progress?.provisional) void loadFeed();
    };
    const refreshAtRotation = () => {
      const next = recommendationWindow();
      if (next === lastWindow || document.hidden) return;
      lastWindow = next;
      void loadFeed();
    };
    const rotationTimer = window.setInterval(refreshAtRotation, 60_000);
    document.addEventListener('visibilitychange', refreshAtRotation);
    const onLanguageChange = () => {
      setLaunchData(null);
      setPersonalizedFeed(null);
      setFeedLoading(true);
      setRefreshStatus('idle');
      refreshRotation = 0;
      recentBatches = [];
      void loadFeed('languages');
    };
    window.addEventListener('veena_languages_changed', onLanguageChange);
    window.addEventListener('veena_taste_updated', onRefresh);
    return () => {
      controller?.abort();
      refreshHome.current = null;
      window.clearInterval(rotationTimer);
      document.removeEventListener('visibilitychange', refreshAtRotation);
      window.removeEventListener('veena_languages_changed', onLanguageChange);
      window.removeEventListener('veena_taste_updated', onRefresh);
    };
  }, [refreshHistory]);

  useEffect(() => {
    if (refreshStatus !== 'error') return;
    const timer = window.setTimeout(() => setRefreshStatus('idle'), 2400);
    return () => window.clearTimeout(timer);
  }, [refreshStatus]);

  React.useLayoutEffect(() => {
    const feed = homeFeed.current;
    if (!feed) return;
    const offset = refreshStatus === 'idle' ? 0 : HOME_REFRESH_OFFSET;
    feed.style.removeProperty('transition');
    feed.style.transform = `translate3d(0, ${offset}px, 0)`;
    if (offset) feed.style.setProperty('--home-pull-opacity', '1');
  }, [refreshStatus]);

  useEffect(() => {
    const scroll = homeScroll.current;
    const feed = homeFeed.current;
    if (!scroll || !feed || refreshStatus === 'refreshing') return;
    let start: { x: number; y: number } | null = null;
    let distance = 0;
    let startOffset = 0;
    let armed = false;
    let frame: number | null = null;
    const showArmed = (ready: boolean) => {
      feed.dataset.armed = String(ready);
      if (pullHint.current) pullHint.current.textContent = ready ? 'Release to refresh' : 'Pull to refresh';
    };
    const settle = (offset: number) => {
      if (frame !== null) cancelAnimationFrame(frame);
      frame = null;
      start = null;
      distance = 0;
      feed.style.removeProperty('transition');
      feed.style.transform = `translate3d(0, ${offset}px, 0)`;
      feed.style.removeProperty('will-change');
    };
    const cancelPull = () => {
      if (start) settle(refreshStatus === 'error' ? HOME_REFRESH_OFFSET : 0);
    };
    const startPull = (event: TouchEvent) => {
      if (event.touches.length !== 1) {
        cancelPull();
        return;
      }
      if (scroll.scrollTop > 1) return;
      start = { x: event.touches[0].clientX, y: event.touches[0].clientY };
      startOffset = Math.max(0, feed.getBoundingClientRect().top - scroll.getBoundingClientRect().top);
      armed = false;
      feed.style.willChange = 'transform';
      showArmed(false);
    };
    const movePull = (event: TouchEvent) => {
      if (!start) return;
      if (event.touches.length !== 1) {
        cancelPull();
        return;
      }
      const { clientX, clientY } = event.touches[0];
      const x = Math.abs(clientX - start.x);
      const y = clientY - start.y;
      if (distance === 0 && x < 6 && Math.abs(y) < 6) return;
      if (!event.cancelable || scroll.scrollTop > 1 || y <= 0 || (distance === 0 && y <= x * 1.35)) {
        cancelPull();
        return;
      }
      event.preventDefault();
      if (distance === 0) feed.style.transition = 'none';
      distance = y;
      const ready = distance >= HOME_PULL_THRESHOLD;
      if (ready !== armed) {
        armed = ready;
        showArmed(ready);
        if (ready) hapticSelection();
      }
      if (frame !== null) return;
      frame = requestAnimationFrame(() => {
        frame = null;
        const offset = startOffset + (174 - startOffset) * distance / (distance + 236);
        feed.style.transform = `translate3d(0, ${offset}px, 0)`;
        feed.style.setProperty('--home-pull-opacity', String(Math.max(0, Math.min(1, (offset - 16) / 30))));
      });
    };
    const finishPull = () => {
      if (!start) return;
      const ready = armed && !!refreshHome.current;
      settle(ready || refreshStatus === 'error' ? HOME_REFRESH_OFFSET : 0);
      if (ready) refreshHome.current?.();
    };
    scroll.addEventListener('touchstart', startPull, { passive: true });
    scroll.addEventListener('touchmove', movePull, { passive: false });
    scroll.addEventListener('touchend', finishPull, { passive: true });
    scroll.addEventListener('touchcancel', cancelPull, { passive: true });
    return () => {
      if (frame !== null) cancelAnimationFrame(frame);
      feed.style.removeProperty('will-change');
      scroll.removeEventListener('touchstart', startPull);
      scroll.removeEventListener('touchmove', movePull);
      scroll.removeEventListener('touchend', finishPull);
      scroll.removeEventListener('touchcancel', cancelPull);
    };
  }, [refreshStatus]);
  const [menuPos, setMenuPos] = React.useState<{x:number;y:number}>({x:0,y:0});
  const longPressTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const longPressTriggeredRef = React.useRef(false);
  const [activeVinylIdx, setActiveVinylIdx] = useState(0);
  const [localLikedIds, setLocalLikedIds] = useState<Set<string>>(new Set());
  const likedIds = propLikedIds ?? localLikedIds;
  const [touchStartX, setTouchStartX] = useState<number | null>(null);
  const [touchStartY, setTouchStartY] = useState<number | null>(null);
  const [listenerName, setListenerName] = useState(() => {
    try {
      return localStorage.getItem('veena_profile_display_name')?.trim() || '';
    } catch (_) {
      return '';
    }
  });

  useEffect(() => {
    const syncName = () => {
      try {
        setListenerName(localStorage.getItem('veena_profile_display_name')?.trim() || '');
      } catch (_) {}
    };
    window.addEventListener('storage', syncName);
    window.addEventListener('veena_profile_name_changed', syncName);
    return () => {
      window.removeEventListener('storage', syncName);
      window.removeEventListener('veena_profile_name_changed', syncName);
    };
  }, []);

  useEffect(() => {
    if (!menuTrack) return;
    return registerBackHandler(() => {
      setMenuTrack(null);
      return true;
    }, 300);
  }, [menuTrack]);

  const [isShortLand, setIsShortLand] = useState<boolean>(() =>
    typeof window !== 'undefined'
      ? window.matchMedia('(orientation: landscape) and (max-height: 540px)').matches
      : false
  );
  const [loadingHero, setLoadingHero] = useState(false);
  const [collectionError, setCollectionError] = useState('');
  const [loadingVinyl, setLoadingVinyl] = useState(false);
  const collectionTracksRef = React.useRef(new Map<string, { day: number; tracks: Track[] }>());
  const lastMixOpener = React.useRef(new Map<string, string>());

  const playMix = (tracks: Track[], title: string, artwork: string, featuredTrack = false) => {
    const first = featuredTrack ? 1 : 0;
    const mix = orderMix(tracks, lastMixOpener.current.get(title), featuredTrack);
    if (mix[first]) lastMixOpener.current.set(title, mix[first].id);
    onPlayAlbum(mix, title, artwork);
  };

  React.useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(orientation: landscape) and (max-height: 540px)');
    const onChange = () => setIsShortLand(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const dynamicHeroReleases = React.useMemo(() => {
    type Card = {
      key: string;
      kind: 'artist' | 'mix' | 'rotation' | 'rediscover' | 'release' | 'playlist';
      eyebrow: string;
      title: string;
      artist: string;
      featuredArtist?: string;
      description: string;
      tracks: Track[];
      collection?: SaavnCollectionItem;
    };
    const cards: Card[] = [];
    const featuredNames = new Set<string>();
    const featuredTracks: Track[] = [];
    const titles = new Set<string>();
    const limit = (personalizedFeed?.hasPersonalization ? 5 : 3) + 3; // reserve replacements

    const add = (card: Card, allowSharedArtist = false) => {
      if (cards.length >= limit || titles.has(normalizeArtistName(card.title))) return false;
      const lead = card.tracks[0];
      const subject = card.featuredArtist || (lead?.artist || card.artist).split(',')[0];
      const name = normalizeArtistName(subject);
      if (!allowSharedArtist && name && featuredNames.has(name)) return false;
      if (lead && featuredTracks.some(track => sameRecording(track, lead))) return false;
      cards.push({ ...card, tracks: distinctRecordings(card.tracks) });
      titles.add(normalizeArtistName(card.title));
      if (name) featuredNames.add(name);
      if (lead) featuredTracks.push(lead);
      return true;
    };

    const artist = personalizedFeed?.topArtists[0];
    const essentialLead = essentials[0];
    if (artist && essentialLead) {
      add({
        key: 'artist:' + normalizeArtistName(artist),
        kind: 'artist',
        eyebrow: 'ARTIST ESSENTIALS',
        title: essentialsTitle,
        artist,
        featuredArtist: artist,
        description: `Start with “${essentialLead.title}”.`,
        tracks: essentials,
      });
    }

    const toHeroTrack = (song: SaavnLaunchData['trendingSongs'][number]): Track => ({
      id: song.id,
      isrc: song.isrc,
      title: song.title,
      artist: song.artist,
      album: song.album,
      artworkUrl: song.artworkUrl,
      streamUrl: song.streamUrl,
      duration: song.duration,
      source: song.ytVideoId ? 'youtube' : 'lossless',
      quality: 'lossless',
      ytVideoId: song.ytVideoId,
      language: song.saavnId ? song.genre : undefined,
    });
    const trending = distinctRecordings((launchData?.trendingSongs ?? []).map(toHeroTrack));
    const recommendations = distinctRecordings(personalizedFeed?.recommendedTracks ?? []);
    const addMix = () => {
      for (const lead of recommendations) {
        const compatible = recommendations.filter(track => !sameRecording(track, lead) && radioCompatibility(lead, track) > 0);
        if (!compatible.length) continue;
        if (add({
          key: 'mix:' + lead.id, kind: 'mix', eyebrow: 'BASED ON YOUR LISTENING',
          title: `More like ${lead.title}`, artist: lead.artist,
          description: 'A mix of related tracks.',
          tracks: [lead, ...compatible].slice(0, 12),
        })) break;
      }
    };
    const addRotation = () => {
      for (const track of trending) {
        if (add({
          key: 'track:' + track.id, kind: 'rotation', eyebrow: 'IN ROTATION',
          title: track.title, artist: track.artist,
          description: track.album || 'Popular in your listening languages.',
          tracks: [track],
        })) break;
      }
    };
    addMix();
    addRotation();

    const rediscovered = personalizedFeed?.heroItems.find(item => item.eyebrow === 'REDISCOVER')?.tracks[0];
    if (rediscovered) {
      add({
        key: 'rediscover:' + rediscovered.id, kind: 'rediscover', eyebrow: 'REDISCOVER',
        title: rediscovered.title, artist: rediscovered.artist,
        description: 'From your listening history.',
        tracks: [rediscovered],
      });
    }

    const releases: Card[] = (launchData?.albums ?? []).filter(collection =>
      collection.type === 'album' && collection.songCount !== 0 && isFeatureArtwork(collection.artworkUrl)
    ).map(collection => ({
        key: 'release:' + collection.id, kind: 'release', eyebrow: 'NEW RELEASE',
        title: collection.title, artist: collection.subtitle || 'Album',
        description: 'Listen to the release.',
        tracks: [], collection,
    }));
    if (!releases.some(card => add(card))) {
      // An album still adds something distinct when the catalog has few eligible artists.
      releases.some(card => add(card, true));
    }
    launchData?.playlists.some(collection => isFeatureArtwork(collection.artworkUrl) && add({
      key: 'playlist:' + collection.id, kind: 'playlist', eyebrow: 'SIGNATURE MIXTAPES',
      title: collection.title, artist: collection.subtitle || 'Mixtape',
      description: 'Explore the mix.',
      tracks: [], collection,
    }, true));
    // Smaller catalogs can still surface other distinct tracks without repeating a feature.
    while (cards.length < limit) {
      const previous = cards.length;
      addRotation();
      if (previous === cards.length) break;
    }

    if (!cards.length) {
      const recent = recentTracks.find(track => track.source !== 'local' && track.duration > 0);
      if (recent) {
        add({
          key: 'recent:' + recent.id, kind: 'rediscover', eyebrow: 'RECENTLY PLAYED',
          title: recent.title, artist: recent.artist,
          description: 'Play it again from your listening history.',
          tracks: [recent],
        });
      }
    }
    return cards;
  }, [launchData, personalizedFeed, essentials, essentialsTitle, recentTracks]);

  type ReadyCard = typeof dynamicHeroReleases[number] & { cover: { url: string; portrait: boolean } };
  const [ready, setReady] = useState<ReadyCard[]>([]);
  const [loadingCovers, setLoadingCovers] = useState(true);
  const [failed, setFailed] = useState<Set<string>>(() => new Set());
  useEffect(() => {
    if (!failed.size) return;
    const retry = window.setTimeout(() => setFailed(new Set()), 30000);
    return () => clearTimeout(retry);
  }, [failed]);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const catalog = [...(launchData?.albums ?? []), ...(personalizedFeed?.forYouCollections ?? [])];
    const limit = personalizedFeed?.hasPersonalization ? 5 : 3;
    const resolved = new Map<string, ReadyCard>();
    setLoadingCovers(true);
    const publish = () => {
      const cards = dynamicHeroReleases.flatMap(card => resolved.get(card.key) ?? []).slice(0, limit);
      setReady(cards);
    };
    const resolve = async (card: typeof dynamicHeroReleases[number]) => {
      const lead = card.tracks[0];
      const artist = card.featuredArtist || lead?.artist.split(',')[0]?.trim();
      const name = normalizeArtistName(artist || '');
      const tried = new Set(failed);
      const load = async (urls: (string | undefined)[], portrait = false) => {
        for (const url of urls.filter(isFeatureArtwork).flatMap(coverSizes)) {
          if (signal.aborted || !isFeatureArtwork(url) || tried.has(url)) continue;
          tried.add(url);
          if (await preloadCover(url, signal) && !signal.aborted) {
            resolved.set(card.key, { ...card, cover: { url, portrait } });
            publish();
            return true;
          }
        }
        return false;
      };
      if (card.collection) return load([card.collection.artworkUrl]);
      if (!lead) return;
      const film = lead.title.match(/\(from\s+["“]([^"”]+)["”]\)/i)?.[1];
      const album = normalizeAlbumName(film || lead.album || '');
      const albumCover = album && !/^(single|unknown|unknown album|various artists)$/.test(album)
        ? catalog.find(item => item.type === 'album' && normalizeAlbumName(item.title) === album)?.artworkUrl : undefined;
      const covers = [lead.artworkUrl, albumCover];
      if (!card.featuredArtist && await load(covers)) return;
      if (!name || signal.aborted) return;
      const credits = card.tracks.flatMap(t => t.artists ?? []).filter(c => normalizeArtistName(c.name) === name);
      const id = (credits.find(c => c.id)?.id || card.tracks.find(t => t.artistId &&
        normalizeArtistName(t.artist.split(',')[0]) === name)?.artistId)?.replace(/^art_/, '');
      const matches = (item: SaavnCollectionItem) => item.type === 'artist' &&
        normalizeArtistName(item.title) === name && (!id || item.id.replace(/^art_/, '') === id);
      const portrait = async () => {
        const profile = catalog.find(matches);
        if (await load([profile?.artworkUrl, ...credits.filter(c => !id || !c.id ||
          c.id.replace(/^art_/, '') === id).map(c => c.image)], true)) return true;
        const artists = (await saavnSearchArtists(artist, 5, signal).catch(() => [])).filter(matches);
        const match = artists.length === 1 ? artists[0] : undefined;
        if (await load([match?.artworkUrl], true)) return true;
        const key = id || match?.id;
        if (!key || signal.aborted) return false;
        const details = await saavnGetArtistDetails(key).catch(() => null);
        return !!details && normalizeArtistName(details.title) === name && load([details.artistImageUrl], true);
      };
      if (card.featuredArtist && (await portrait() || await load(covers))) return;
      if (signal.aborted) return;
      const query = lead.title + ' ' + artist;
      const songs = await saavnSearchSongs(query, 'high', 8, signal).catch(() => []);
      if (await load(songs.filter(t => sameRecording(t, lead)).map(t => t.artworkUrl))) return;
      if (signal.aborted) return;
      const videos = await searchInnerTube(query, signal).catch(() => []);
      if (await load(videos.filter(t => sameRecording(t, lead)).map(t => t.artworkUrl))) return;
      if (!card.featuredArtist && !signal.aborted && await portrait()) return;
      const related = [...card.tracks, ...songs, ...(personalizedFeed?.recommendedTracks ?? []),
        ...(launchData?.trendingSongs ?? [])].filter(t => t.artist.split(',').some(a => normalizeArtistName(a) === name));
      if (await load(related.map(t => t.artworkUrl).slice(0, 6)) || signal.aborted) return;
      const more = await saavnSearchSongs(artist, 'high', 8, signal).catch(() => []);
      await load(more.filter(t => t.artist.split(',').some(a => normalizeArtistName(a) === name)).map(t => t.artworkUrl));
    };
    const run = async () => {
      // Preload spare slides too, so one slow provider never holds up the carousel.
      await Promise.allSettled(dynamicHeroReleases.map(resolve));
      if (!signal.aborted) { publish(); setLoadingCovers(false); }
    };
    void run();
    const retry = () => setFailed(new Set());
    window.addEventListener('online', retry);
    return () => { controller.abort(); window.removeEventListener('online', retry); };
  }, [dynamicHeroReleases, launchData, personalizedFeed, failed]);
  const [swipingHeroItems, setSwipingHeroItems] = useState<ReadyCard[] | null>(null);
  const repeat = React.useMemo(() => {
    const tracks = onRepeat(repeatHistory, likedIds);
    const covers = repeatCovers(tracks.filter(t => isFeatureArtwork(t.artworkUrl)), repeatDay);
    if (!covers.length) return null;
    const card: ReadyCard = {
      key: 'on-repeat', kind: 'mix', eyebrow: 'MADE FOR YOU', title: 'On Repeat',
      artist: tracks.length + ' songs · Updated daily', description: 'The songs you keep coming back to.',
      tracks, cover: { url: covers[0], portrait: false },
    };
    return { card, covers };
  }, [repeatHistory, likedIds, repeatDay]);
  const heroItems = (swipingHeroItems ?? (repeat ? [repeat.card, ...ready] : ready)).filter(card => card.key === 'on-repeat' || !failed.has(card.cover.url));
  const activeHeroIdx = Math.max(0, heroItems.findIndex(item => item.key === activeHeroKey));
  const currentHero = heroItems[activeHeroIdx];
  visibleHeroKey.current = currentHero?.key ?? null;
  const signaturePicks = React.useMemo(() => {
    const tapes = [...(launchData?.playlists ?? []), ...(launchData?.trending ?? [])];
    const albums = [...(launchData?.albums ?? []), ...(personalizedFeed?.forYouCollections.filter(item => item.type === 'album') ?? [])];
    const picks: SaavnCollectionItem[] = [];
    const seen = new Set<string>();
    let nextTape = 0;
    let nextAlbum = 0;
    while (picks.length < 10 && (nextTape < tapes.length || nextAlbum < albums.length)) {
      const pickAlbum = nextAlbum < albums.length && (picks.length % 3 === 1 || nextTape >= tapes.length);
      const item = pickAlbum ? albums[nextAlbum++] : tapes[nextTape++];
      const title = normalizeAlbumName(item.title);
      if (!title || seen.has(title) || !isFeatureArtwork(item.artworkUrl)) continue;
      seen.add(title);
      picks.push(item);
    }
    return picks;
  }, [launchData, personalizedFeed?.forYouCollections]);
  visibleExposure.current = {
    artist: essentials.length ? personalizedFeed?.topArtists[0] : undefined,
    ids: [
      ...heroItems.flatMap(card => card.collection ? [card.collection.id] : card.tracks[0] ? [card.tracks[0].id] : []),
      ...signaturePicks.map(item => item.id),
    ],
  };
  const billboardArtwork = currentHero?.cover.url;
  const billboardPortrait = currentHero?.cover.portrait;
  const portraitArtist = currentHero?.featuredArtist;


  const vinylPresents = React.useMemo(() => {
    return OG_INDIAN_VINYL_CRATES.map((og, idx) => {
      const preset = VINYL_PRESENTS[idx % VINYL_PRESENTS.length];
      return {
        ...preset,
        id: og.id,
        title: og.title,
        src: og.src,
        tracks: [] as Track[],
        collection: undefined as SaavnCollectionItem | undefined,
        ogQueries: og.queries,
        credits: [
          { label: 'Curator', value: og.curator },
          { label: 'Tracks', value: '20 Songs' },
          { label: 'Side A', value: og.sideA },
        ],
      };
    });
  }, []);

  const fetchCollectionTracks = React.useCallback(async (col: SaavnCollectionItem): Promise<Track[]> => {
    const cacheKey = `${col.type}:${col.id}`;
    const day = localRotationDay();
    const cached = collectionTracksRef.current.get(cacheKey);
    if (cached?.day === day) return cached.tracks;

    let details = col.type === 'album'
      ? await saavnGetAlbumDetails(col.id, 'lossless')
      : await saavnGetPlaylistDetails(col.id, 'lossless');
    if (col.type !== 'album') details = await expandSparseCollectionDetails(details, col, 'lossless');
    const rawTracks = details?.tracks || [];
    const mapped = await Promise.all(rawTracks.slice(0, 40).map(r => buildTrack(r, 'lossless')));
    if (mapped.length > 0) {
      collectionTracksRef.current.set(cacheKey, { day, tracks: mapped });
    }
    return mapped;
  }, []);

  // Silently prefetch active hero collection so clicking Listen Now starts instantly
  React.useEffect(() => {
    if (currentHero?.collection) {
      fetchCollectionTracks(currentHero.collection).catch(() => {});
    }
  }, [currentHero?.collection?.id, fetchCollectionTracks]);

  const handlePlayCollectionImmediate = async (
    col?: SaavnCollectionItem,
    fallbackTracks?: Track[],
    title?: string,
    art?: string,
    kind: 'hero' | 'vinyl' = 'hero',
    ogQueries?: string[],
    keepLead = false
  ) => {
    setCollectionError('');
    if (ogQueries && ogQueries.length > 0) {
      const cacheKey = `og:${ogQueries.join('|')}`;
      const day = localRotationDay();
      const cached = collectionTracksRef.current.get(cacheKey);
      if (cached?.day === day) {
        playMix(cached.tracks, title || 'OG Indian Classics', art || '');
        return;
      }
      kind === 'hero' ? setLoadingHero(true) : setLoadingVinyl(true);
      try {
        const batches = await Promise.all(ogQueries.map((q) => saavnSearchSongs(q, 'lossless', 12)));
        const seen = new Set<string>();
        const rawSongs = batches.flat().filter((s) => {
          if (!s?.id || seen.has(s.id)) return false;
          if (s.duration && s.duration <= 45) return false;
          seen.add(s.id);
          return true;
        });
        const mapped = await Promise.all(rawSongs.slice(0, 20).map((r) => buildTrack(r, 'lossless')));
        if (mapped.length > 0) {
          collectionTracksRef.current.set(cacheKey, { day, tracks: mapped });
          playMix(mapped, title || 'OG Indian Classics', art || mapped[0]?.artworkUrl || '');
          return;
        }
      } catch {
        // Fallback below
      } finally {
        kind === 'hero' ? setLoadingHero(false) : setLoadingVinyl(false);
      }
    }
    if (col) {
      kind === 'hero' ? setLoadingHero(true) : setLoadingVinyl(true);
      try {
        const tracks = await fetchCollectionTracks(col);
        if (tracks.length > 0) {
          const play = col.type === 'album' ? onPlayAlbum : playMix;
          play(tracks, col.title || title || 'Veena Mix', col.artworkUrl || art || '');
          return;
        }
      } catch {
        // Fallback below
      } finally {
        kind === 'hero' ? setLoadingHero(false) : setLoadingVinyl(false);
      }
    }
    if (!fallbackTracks?.length) {
      setCollectionError('Couldn’t load the tracks for this collection. Tap Play to try again.');
      return;
    }
    playMix(fallbackTracks, title || 'Veena Mix', art || '', keepLead || title === essentialsTitle);
  };

  const toggleLike = (track: Track, e: React.MouseEvent) => {
    e.stopPropagation();
    if (onAddToLiked) {
      onAddToLiked(track);
      return;
    }
    setLocalLikedIds(prev => {
      const next = new Set(prev);
      next.has(track.id) ? next.delete(track.id) : next.add(track.id);
      return next;
    });
  };

  const handlePlayHero = () => {
    if (!currentHero) return;
    if (currentHero.key === 'on-repeat') {
      onPlayAlbum(currentHero.tracks, currentHero.title, billboardArtwork);
      return;
    }
    void handlePlayCollectionImmediate(
      currentHero.collection,
      currentHero.tracks,
      currentHero.title,
      billboardArtwork,
      'hero',
      undefined,
      true
    );
  };

  const handleTouchStart = (e: React.TouchEvent) => {
    setSwipingHeroItems(heroItems);
    setTouchStartX(e.touches[0].clientX);
    setTouchStartY(e.touches[0].clientY);
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    if (touchStartX === null || touchStartY === null) return;
    const deltaX = touchStartX - e.changedTouches[0].clientX;
    const deltaY = Math.abs(touchStartY - e.changedTouches[0].clientY);
    if (heroItems.length && Math.abs(deltaX) > 48 && Math.abs(deltaX) > deltaY * 1.4) {
      const step = deltaX > 0 ? 1 : -1;
      setActiveHeroKey(heroItems[(activeHeroIdx + step + heroItems.length) % heroItems.length].key);
    }
    setSwipingHeroItems(null);
    setTouchStartX(null);
    setTouchStartY(null);
  };

  return (
    <div ref={homeScroll} className="h-full overflow-y-auto overflow-x-hidden overscroll-y-none touch-pan-y max-w-[1600px] mx-auto">
      <div
        ref={homeFeed}
        className="group/home-feed relative transition-transform duration-[260ms] ease-[cubic-bezier(0.18,0.82,0.22,1)] motion-reduce:transition-none"
      >
        <div className="pointer-events-none absolute inset-x-0 bottom-full flex h-12 items-center justify-center">
          <div
            role="status"
            className="flex items-center gap-2 text-[11px] font-medium tracking-wide text-white/55"
            style={{ opacity: 'var(--home-pull-opacity, 0)' }}
          >
            {refreshStatus === 'refreshing' ? (
              <><Loader2 size={14} className="text-[#FA2D48] motion-safe:animate-spin" aria-hidden="true" />Refreshing…</>
            ) : refreshStatus === 'error' ? 'Couldn’t refresh' : (
              <span aria-hidden="true" className="flex items-center gap-2">
                <ArrowDown size={14} className="transition-transform duration-150 group-data-[armed=true]/home-feed:rotate-180 group-data-[armed=true]/home-feed:text-[#FA2D48] motion-reduce:transition-none" />
                <span ref={pullHint}>Pull to refresh</span>
              </span>
            )}
          </div>
        </div>
      <div className="px-3 sm:px-6 md:px-8 pt-4 sm:pt-6 short-land:pt-2 pb-[calc(10rem+env(safe-area-inset-bottom,0px))] short-land:pb-[calc(8.5rem+env(safe-area-inset-bottom,0px))] lg:pb-28 space-y-8 sm:space-y-10 short-land:space-y-4">
      {/* ========================================================= */}
      {/* HEADER WITH LARGE TITLE */}
      {/* ========================================================= */}
      <div className="relative flex items-center justify-between pb-1">
        <div>
          <div className="flex items-center gap-1 -my-1">
            <h1 className="text-2xl sm:text-3xl md:text-4xl short-land:text-xl font-extrabold tracking-tight text-white">
              Listen Now
            </h1>
          </div>
          <p className="text-xs md:text-sm text-white/50 font-medium mt-0.5 leading-snug">
            {`Curated for ${listenerName || 'you'}`}
          </p>
        </div>
        <div className="flex items-center gap-2 self-start">
          <button
            type="button"
            onClick={() => refreshHome.current?.()}
            disabled={refreshStatus === 'refreshing'}
            className="sr-only focus:not-sr-only focus:rounded-full focus:border focus:border-white/25 focus:px-3 focus:py-1.5 focus:text-xs focus:text-white"
          >
            Refresh Listen Now
          </button>
          <button
            onClick={() => onNavigateTab('browse')}
            className="hidden sm:flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold text-white/80 bg-white/10 hover:bg-white/20 transition-all"
          >
            <span>Browse All</span>
            <ChevronRight size={14} />
          </button>
          <AssistantButton />
        </div>
      </div>

      {/* ========================================================= */}
      {/* 1. TOP EDITORIAL HERO BILLBOARD (Apple Music Signature) */}
      {/* ========================================================= */}
      {currentHero ? <div className="relative" style={{ contain: 'layout style' }}>
        <div
          onTouchStart={handleTouchStart}
          onTouchEnd={handleTouchEnd}
          onTouchCancel={() => { setSwipingHeroItems(null); setTouchStartX(null); setTouchStartY(null); }}
          className="relative rounded-3xl overflow-hidden bg-black/60 border border-white/20 shadow-[0_16px_50px_rgba(0,0,0,0.6),inset_0_1px_1.5px_rgba(255,255,255,0.3),inset_0_-1px_1px_rgba(255,255,255,0.08)] select-none"
        >
          {/* Specular Top Rim Light */}
          <div className="absolute top-0 left-0 right-0 h-[1px] bg-gradient-to-r from-transparent via-white/50 to-transparent pointer-events-none z-20" />

          <div className={cn('relative flex flex-col short-land:flex-row lg:flex-row items-stretch overflow-hidden',
            'h-[440px] sm:h-[520px] short-land:h-[172px] lg:h-[360px]')}>
            {/* Billboard Image Banner */}
            {billboardArtwork && <div className="lg:w-7/12 short-land:w-1/2 relative h-[270px] sm:h-[340px] short-land:h-full lg:h-full shrink-0 overflow-hidden order-1 short-land:order-2 lg:order-2">
              {currentHero.key === 'on-repeat' && repeat ? (
                <button type="button" className="repeat-art" aria-label="Open On Repeat playlist"
                  onClick={() => setRepeatList(currentHero.tracks)}>
                  <img src={repeat.covers[0]} alt="" />
                  <span className="repeat-grid" data-size={repeat.covers.length} data-flip={repeatDay % 2 === 0}>
                    {repeat.covers.map((src, i) => (
                      <span key={src} style={{ animationDelay: i * 38 + 'ms' }}>
                        <CachedImage src={src} loading="eager" alt="" className="h-full w-full object-cover" />
                      </span>
                    ))}
                  </span>
                </button>
              ) : <img
                src={billboardArtwork}
                alt={billboardPortrait ? portraitArtist : ''}
                onError={() => setFailed(previous => new Set(previous).add(billboardArtwork))}
                className={cn('absolute inset-0 h-full w-full',
                  billboardPortrait ? 'object-cover object-[center_34%]' : 'object-fill')}
              />}
              {billboardPortrait && <div className="absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-black/65 to-transparent pointer-events-none short-land:hidden lg:hidden" />}
            </div>}

            {/* Billboard Editorial Details */}
            <div className="lg:w-5/12 short-land:w-1/2 flex-1 min-h-0 overflow-hidden p-4 sm:p-6 md:p-7 short-land:p-3.5 flex flex-col justify-center order-2 short-land:order-1 lg:order-1 relative z-10 bg-black/55 short-land:border-r short-land:border-white/10 lg:border-r lg:border-white/10">
              <div className="space-y-2 short-land:space-y-1 min-w-0">
                <div className="flex items-center min-w-0">
                  <MarqueeText
                    text={currentHero.eyebrow}
                    active
                    containerClassName="w-full"
                    className="text-[10px] font-bold tracking-widest text-[#FA2D48] uppercase"
                  />
                </div>

                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0 flex-1 space-y-0.5 sm:space-y-1">
                    <h2 className="text-lg sm:text-2xl md:text-3xl short-land:text-base font-extrabold tracking-tight text-white leading-tight line-clamp-2">
                      {currentHero.title}
                    </h2>
                    <MarqueeText
                      as="p"
                      text={currentHero.artist}
                      active
                      className="text-xs sm:text-sm short-land:text-xs font-semibold text-[#FA2D48]"
                    />
                  </div>

                  <button
                    onClick={handlePlayHero}
                    disabled={loadingHero}
                    className="flex items-center gap-1.5 px-4 sm:px-5 short-land:px-3.5 py-2 sm:py-2.5 short-land:py-1.5 rounded-full bg-[#FA2D48] hover:bg-[#ff3b53] disabled:opacity-80 text-white font-semibold text-xs sm:text-sm short-land:text-xs shadow-[0_4px_18px_rgba(250,45,72,0.4)] transition-all active:scale-95 whitespace-nowrap shrink-0"
                  >
                    {loadingHero ? (
                      <Loader2 size={14} className="animate-spin" />
                    ) : (
                      <Play size={13} fill="currentColor" />
                    )}
                    <span>{loadingHero ? 'Loading...' : 'Play'}</span>
                  </button>
                </div>

                <p className="text-xs md:text-sm short-land:text-[11px] text-white/60 line-clamp-2 short-land:line-clamp-1 leading-snug pt-0.5">
                  {currentHero.description}
                </p>
              </div>
            </div>
          </div>

          {/* Carousel indicators with compact translucent pill */}
          <div className="absolute top-4 right-4 z-20 flex gap-1.5 px-2.5 py-1.5 rounded-full bg-black/60 border border-white/20 shadow-md">
            {heroItems.map((_, i) => (
              <button
                key={i}
                onClick={() => setActiveHeroKey(heroItems[i].key)}
                className={cn(
                  'w-2 h-2 rounded-full transition-all',
                  activeHeroIdx % heroItems.length === i ? 'w-6 bg-[#FA2D48]' : 'bg-white/40 active:bg-white/80'
                )}
                aria-label={`Slide ${i + 1}`}
              />
            ))}
          </div>
        </div>
      </div> : (
        <div role="status" className="h-[440px] sm:h-[520px] short-land:h-[172px] lg:h-[360px] rounded-3xl border border-white/10 bg-white/5 px-5 py-8 text-sm text-white/60">
          {feedLoading || loadingCovers ? 'Loading your recommendations…' : 'Recommendations are unavailable right now.'}
        </div>
      )}
      {collectionError && <p role="status" className="text-sm text-white/60">{collectionError}</p>}

      {/* ========================================================= */}
      {/* 2. 3D VINYL MASTER PRESSINGS CAROUSEL (User Integrated) */}
      {/* ========================================================= */}
      <div className="space-y-4 pt-8 sm:pt-9 short-land:pt-2">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <span className="text-[10px] font-bold text-[#FA2D48] tracking-widest uppercase">
              Curated · Sadabahar
            </span>
            <h3 className="text-xl md:text-2xl font-bold tracking-tight text-white">
              OG Indian Mixtapes
            </h3>
          </div>
          <button
            onClick={() => {
              const rec = vinylPresents[activeVinylIdx % vinylPresents.length] || vinylPresents[0];
              if (rec) {
                void handlePlayCollectionImmediate(rec.collection, rec.tracks, rec.title, rec.src, 'vinyl', rec.ogQueries);
              }
            }}
            disabled={loadingVinyl}
            className="flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-semibold text-white bg-[#FA2D48] hover:bg-[#ff3b53] disabled:opacity-80 active:scale-95 transition-all shadow-md whitespace-nowrap shrink-0"
          >
            {loadingVinyl ? (
              <Loader2 size={13} className="animate-spin" />
            ) : (
              <Play size={13} fill="currentColor" />
            )}
            <span>{loadingVinyl ? 'Loading...' : 'Play Playlist'}</span>
          </button>
        </div>

        {/* 3D Vinyl Stage */}
        <div className="relative w-full h-[420px] sm:h-[460px] short-land:h-[315px] rounded-3xl bg-[#0C0C10]/95 border border-white/15 overflow-hidden shadow-[0_20px_60px_rgba(0,0,0,0.7),inset_0_1px_1.5px_rgba(255,255,255,0.2)] flex flex-col justify-between p-4 sm:p-5 short-land:p-3">
          {/* Top specular highlight rim */}
          <div className="absolute top-0 left-8 right-8 h-[1px] bg-gradient-to-r from-transparent via-white/30 to-transparent pointer-events-none" />

          {/* Card Header Info */}
          <div className="relative z-20 flex items-center justify-between">
            <div className="min-w-0 pr-2 flex-1">
              <span className="text-[10px] font-bold text-[#FA2D48] tracking-widest uppercase">
                Curated Playlist
              </span>
              <MarqueeText
                as="h4"
                text={vinylPresents[activeVinylIdx % vinylPresents.length]?.title || ''}
                active
                className="text-base sm:text-lg font-bold text-white tracking-tight"
              />
              <MarqueeText
                as="p"
                text={`${vinylPresents[activeVinylIdx % vinylPresents.length]?.credits?.find(c => c.label === 'Curator')?.value || ''} · ${vinylPresents[activeVinylIdx % vinylPresents.length]?.credits?.find(c => c.label === 'Tracks')?.value || '25 Songs'} · Lossless`}
                active
                className="text-xs text-white/50 font-medium"
              />
            </div>
            <div className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/[0.08] border border-white/10 text-white/70 text-[10px] font-semibold tracking-wider uppercase whitespace-nowrap flex-shrink-0">
              <Disc3 size={11} className="text-[#FA2D48]" />
              <span>Veena Edition</span>
            </div>
          </div>

          {/* 3D Vinyl Carousel Canvas */}
          <div className="relative w-full h-[300px] short-land:h-[190px] flex items-center justify-center overflow-visible">
            <DiscCascadeCarousel
              items={vinylPresents}
              height={isShortLand ? '195px' : '300px'}
              discSize={isShortLand ? '136px' : '220px'}
              spacing={isShortLand ? 0.5 : 0.72}
              brand=""
              indexLabel=""
              hint=""
              defaultIndex={activeVinylIdx}
              loop
              autoplay={0}
              background="transparent"
              color="#FFFFFF"
              frame={false}
              ariaLabel="Veena 3D Vinyl Playlists"
              fontHref="https://fonts.googleapis.com/css2?family=Instrument+Serif:ital@0;1&family=Oswald:wght@600;700&display=swap"
              onIndexChange={setActiveVinylIdx}
              onSelect={(_item, index) => {
                const rec = vinylPresents[index % vinylPresents.length];
                if (rec) {
                  void handlePlayCollectionImmediate(rec.collection, rec.tracks, rec.title, rec.src, 'vinyl', rec.ogQueries);
                }
              }}
              details={false}
              reviews={false}
              controls={true}
              showCount={false}
              serif='"Instrument Serif", Georgia, serif'
              display='"Oswald", sans-serif'
            />
          </div>

          {/* Card Footer Cue (Divider line removed) */}
          <div className="relative z-20 flex items-center justify-between pt-1 text-xs text-white/60 min-w-0">
            <MarqueeText
              text={`${vinylPresents[activeVinylIdx % vinylPresents.length]?.title || ''} • ${(() => {
                const active = vinylPresents[activeVinylIdx % vinylPresents.length];
                const val = active?.credits?.find(c => c.label === 'Side A')?.value;
                const str = Array.isArray(val) ? val.join(' • ') : (val || '');
                return str.replace(' — ', ' • ');
              })()}`}
              active
              containerClassName="w-full"
              className="font-semibold text-white/90 text-xs"
            />
          </div>
        </div>
      </div>

      {/* ========================================================= */}
      {/* 3. HEAVY ROTATION / LIVE RELEASES */}
      {/* ========================================================= */}
      {/* 3. HEAVY ROTATION (Personalized Albums & Live Releases)   */}
      {/* ========================================================= */}
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => {
              hapticSelection();
              if (essentials.length) playMix(essentials, essentialsTitle, essentials[0].artworkUrl);
              else onNavigateTab('browse', { browseFilter: 'all' });
            }}
            className="flex items-center gap-1.5 min-w-0 flex-1 text-left group active:opacity-75"
          >
            <h3 className="text-xl md:text-2xl short-land:text-base font-bold tracking-tight text-white leading-tight group-hover:text-[#FA2D48] transition-colors">
              {essentialsTitle || 'Heavy Rotation'}
            </h3>
            <ChevronRight size={18} className="text-white/40 group-hover:text-[#FA2D48] group-hover:translate-x-0.5 transition-all shrink-0" />
          </button>
          <span className="text-xs text-white/40 whitespace-nowrap shrink-0">
            In Rotation
          </span>
        </div>

        <div className="flex overflow-x-auto gap-3 sm:gap-3.5 md:gap-4 pb-2 scrollbar-none -mx-3 px-3 sm:mx-0 sm:px-0 [&>*]:w-[138px] [&>*]:sm:w-[158px] [&>*]:md:w-[172px] [&>*]:short-land:w-[128px] [&>*]:flex-shrink-0">
          {essentials.length ? essentials.map((track, index) => (
            <button key={track.id} type="button" className="group space-y-2.5 text-left"
              onClick={() => onPlayAlbum([...essentials.slice(index), ...essentials.slice(0, index)], essentialsTitle, track.artworkUrl)}>
              <div className="aspect-square overflow-hidden rounded-xl bg-white/5">
                <CachedImage src={track.artworkUrl} alt="" className="h-full w-full object-cover transition-transform group-hover:scale-105" />
              </div>
              <div>
                <p className="truncate text-xs font-semibold text-white sm:text-sm">{track.title}</p>
                <p className="truncate text-[11px] text-white/50 sm:text-xs">{track.artist}</p>
              </div>
            </button>
          )) : (() => {
            const combined = [
              ...(personalizedFeed?.forYouCollections || []),
              ...(launchData?.albums || []),
              ...(launchData?.trending || []),
            ].filter((c, idx, arr) => c && c.id && arr.findIndex((x) => x.id === c.id) === idx);
            return combined.length > 0
              ? combined.slice(0, 12).map((album) => (
                <div
                  key={album.id}
                  onClick={() => setOpenCollection(album)}
                  className="group cursor-pointer space-y-2.5"
                >
                  <div className="relative aspect-square rounded-xl overflow-hidden bg-black/40 shadow-lg shadow-black/40 group-hover:shadow-2xl transition-all">
                    <CachedImage
                      src={album.artworkUrl}
                      alt={album.title}
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                    />
                    <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                      <div className="w-12 h-12 rounded-full bg-[#FA2D48] text-white flex items-center justify-center shadow-xl active:scale-90 transition-transform">
                        <Play size={20} fill="currentColor" className="ml-0.5" />
                      </div>
                    </div>
                  </div>
                  <div className="space-y-0.5">
                    <p className="text-xs sm:text-sm font-semibold text-white truncate group-hover:text-[#FA2D48] transition-colors">
                      {album.title}
                    </p>
                    <p className="text-[11px] sm:text-xs text-white/50 truncate">
                      {album.subtitle}
                    </p>
                  </div>
                </div>
              ))
            : <p className="!w-auto text-sm text-white/50">No recommendations to show yet.</p>;
          })()}
        </div>
      </div>

      {/* ========================================================= */}
      {/* 3B. SIGNATURE MIXTAPES (Live Editorial Playlists) */}
      {/* ========================================================= */}
      {signaturePicks.length > 0 && (
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => {
                hapticSelection();
                onNavigateTab('browse', { browseFilter: 'all' });
              }}
              className="flex items-center gap-1.5 min-w-0 flex-1 text-left group active:opacity-75"
            >
              <h3 className="text-xl md:text-2xl short-land:text-base font-bold tracking-tight text-white leading-tight group-hover:text-[#FA2D48] transition-colors">
                Signature Mixtapes
              </h3>
              <ChevronRight size={18} className="text-white/40 group-hover:text-[#FA2D48] group-hover:translate-x-0.5 transition-all shrink-0" />
            </button>
            <span className="text-xs text-white/40 whitespace-nowrap shrink-0">Albums &amp; Mixtapes</span>
          </div>

          <div ref={signatureShelf} className="flex overflow-x-auto gap-3 sm:gap-3.5 md:gap-4 pb-2 scrollbar-none -mx-3 px-3 sm:mx-0 sm:px-0 [&>*]:w-[138px] [&>*]:sm:w-[158px] [&>*]:md:w-[172px] [&>*]:short-land:w-[128px] [&>*]:flex-shrink-0">
            {signaturePicks.map((pl) => (
              <div
                key={pl.id}
                onClick={() => setOpenCollection(pl)}
                className="group cursor-pointer space-y-2"
              >
                <div className="relative aspect-square rounded-xl overflow-hidden bg-black/40 border border-white/10 shadow-lg">
                  <CachedImage
                    src={pl.artworkUrl}
                    alt={pl.title}
                    className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                  />
                  <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                    <div className="w-11 h-11 rounded-full bg-[#FA2D48] text-white flex items-center justify-center shadow-xl">
                      <Play size={18} fill="currentColor" className="ml-0.5" />
                    </div>
                  </div>
                </div>
                <div className="space-y-0.5">
                  <p className="text-xs sm:text-sm font-semibold text-white truncate group-hover:text-[#FA2D48] transition-colors">
                    {pl.title}
                  </p>
                  <p className="text-[11px] text-white/50 truncate">{pl.subtitle || (pl.type === 'album' ? 'Album' : 'Playlist')}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ========================================================= */}
      {/* Recently played */}
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-xl md:text-2xl font-bold tracking-tight text-white">Recently Played</h3>
          {recentTracks.length > 9 && (
            <button type="button" onClick={() => setShowHistory(true)}
              aria-haspopup="dialog" className="text-xs font-semibold text-[#FA2D48]">
              See all
            </button>
          )}
        </div>
        {!recentTracks.length && <p className="text-sm text-white/55">Songs you listen to will appear here.</p>}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-3 2xl:grid-cols-4 gap-2">
          {recentTracks.slice(0, 9).map((track, idx) => {
            const isCurrent = currentTrackId === track.id;
            return (
              <div
                key={track.id}
                onClick={() => {
                  if (longPressTriggeredRef.current) {
                    longPressTriggeredRef.current = false;
                    return;
                  }
                  onPlayTrack({
                    ...track,
                    quality,
                    isLossless: quality === 'lossless',
                  } as Track);
                }}
                onContextMenu={(e) => { e.preventDefault(); setMenuPos({ x: e.clientX, y: e.clientY }); setMenuTrack({ ...track, quality, isLossless: quality === 'lossless' } as Track); }}
                onTouchStart={(e) => {
                  longPressTriggeredRef.current = false;
                  const tx = e.touches[0]?.clientX ?? 24;
                  const ty = e.touches[0]?.clientY ?? 200;
                  if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
                  longPressTimerRef.current = setTimeout(() => {
                    longPressTriggeredRef.current = true;
                    hapticSelection();
                    setMenuPos({ x: tx, y: ty });
                    setMenuTrack({ ...track, quality, isLossless: quality === 'lossless' } as Track);
                  }, 500);
                }}
                onTouchEnd={() => {
                  if (longPressTimerRef.current) {
                    clearTimeout(longPressTimerRef.current);
                    longPressTimerRef.current = null;
                  }
                }}
                onTouchMove={() => {
                  if (longPressTimerRef.current) {
                    clearTimeout(longPressTimerRef.current);
                    longPressTimerRef.current = null;
                  }
                }}
                className={cn(
                  'veena-list-row flex items-center gap-2.5 sm:gap-3.5 p-2 sm:p-2.5 rounded-2xl transition-colors cursor-pointer group active:scale-[0.98]',
                  isCurrent
                    ? 'bg-[#1D1216]/95 border border-[#FA2D48]/35 shadow-[0_8px_28px_rgba(250,45,72,0.18)]'
                    : 'bg-[#121216]/85 border border-white/10 hover:border-white/25 hover:bg-white/[0.07]'
                )}
              >
                {/* Chart Rank */}
                <span className="w-4 sm:w-5 text-center font-bold text-xs sm:text-sm text-white/40 group-hover:text-white">
                  {idx + 1}
                </span>

                {/* Artwork */}
                <div className="relative w-10 h-10 sm:w-12 sm:h-12 rounded-xl overflow-hidden flex-shrink-0 bg-black/40">
                  <CachedImage
                    src={track.artworkUrl}
                    alt={track.title}
                    className="w-full h-full object-cover"
                  />
                  {isCurrent && isPlaying ? (
                    <div className="absolute inset-0 bg-black/50 flex items-center justify-center">
                      <MusicalWaves isPlaying={isPlaying} size="sm" color="#FA2D48" />
                    </div>
                  ) : (
                    <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                      <Play size={16} fill="white" className="text-white ml-0.5" />
                    </div>
                  )}
                </div>

                {/* Details */}
                <div className="flex-1 min-w-0 space-y-0.5 overflow-hidden">
                  <div className="flex items-center gap-1.5 min-w-0">
                    {isCurrent ? (
                      <MarqueeText
                        as="p"
                        text={track.title}
                        active
                        containerClassName="flex-1 min-w-0"
                        className="text-xs sm:text-sm font-semibold leading-snug text-[#FA2D48]"
                      />
                    ) : (
                      <p className="flex-1 min-w-0 truncate text-xs sm:text-sm font-semibold leading-snug text-white">
                        {track.title}
                      </p>
                    )}
                    {(track as any).isExplicit && (
                      <span className="apple-badge-explicit shrink-0">E</span>
                    )}
                  </div>
                  {isCurrent ? (
                    <MarqueeText
                      as="p"
                      text={track.artist}
                      active
                      containerClassName="min-w-0 w-full"
                      className="text-[11px] sm:text-xs text-white/50 leading-snug"
                    />
                  ) : (
                    <p className="min-w-0 w-full truncate text-[11px] sm:text-xs text-white/50 leading-snug">
                      {track.artist}
                    </p>
                  )}
                </div>

                {/* Actions */}
                <div className="flex items-center gap-0.5 text-white/45 shrink-0">
                  <button
                    onClick={(e) => toggleLike(track, e)}
                    className="w-8 h-8 flex items-center justify-center rounded-full hover:text-[#FA2D48] active:scale-90 transition-all shrink-0"
                    aria-label={likedIds.has(track.id) ? 'Unlike' : 'Like'}
                  >
                    <Heart size={14} fill={likedIds.has(track.id) ? '#FA2D48' : 'none'} className={likedIds.has(track.id) ? 'text-[#FA2D48]' : ''} />
                  </button>
                  <span className="w-10 text-right text-[11px] font-mono tabular-nums shrink-0">
                    {Math.floor(track.duration / 60)}:{(track.duration % 60).toString().padStart(2, '0')}
                  </span>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      hapticSelection();
                      const rect = e.currentTarget.getBoundingClientRect();
                      setMenuPos({ x: rect.left - 180, y: rect.bottom + 4 });
                      setMenuTrack({ ...track, quality, isLossless: quality === 'lossless' } as Track);
                    }}
                    className="w-8 h-8 flex items-center justify-center rounded-full hover:text-white active:scale-90 transition-all shrink-0"
                    aria-label="More options"
                  >
                    <MoreHorizontal size={15} />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* ========================================================= */}
      {/* 4. BROWSE BY CATEGORY & MOOD (Apple Music Tiles with Photos) */}
      {/* ========================================================= */}
      <div className="space-y-4 pb-6">
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-xl md:text-2xl font-bold tracking-tight text-white min-w-0 flex-1 leading-tight">
            Browse by Genre & Mood
          </h3>
          <button
            onClick={() => onNavigateTab('browse')}
            className="text-xs font-semibold text-[#FA2D48] hover:underline whitespace-nowrap shrink-0"
          >
            See All
          </button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 xl:grid-cols-8 short-land:grid-cols-4 gap-2.5 sm:gap-3 short-land:gap-2">
          {APPLE_CATEGORIES.map(cat => (
            <div
              key={cat.id}
              onClick={() => {
                hapticSelection();
                onNavigateTab('search', { searchQuery: cat.title });
              }}
              className="group relative h-24 sm:h-28 short-land:h-16 rounded-2xl p-3 sm:p-4 short-land:p-2.5 flex flex-col justify-between cursor-pointer overflow-hidden shadow-[0_8px_24px_rgba(0,0,0,0.4)] border border-white/15 hover:border-white/30 active:scale-95 transition-all bg-[#121216]"
            >
              <div className="absolute top-0 left-0 right-0 h-[1px] bg-gradient-to-r from-transparent via-white/30 to-transparent pointer-events-none z-10" />
              {cat.imageUrl && (
                <CachedImage
                  src={cat.imageUrl}
                  alt={cat.title}
                  className="absolute inset-0 w-full h-full object-cover transition-transform duration-500 group-hover:scale-105 pointer-events-none"
                />
              )}
              <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/45 to-black/35 pointer-events-none" />
              <span className="relative z-10 text-xs sm:text-sm font-extrabold text-white tracking-tight [text-shadow:0_2px_6px_rgba(0,0,0,0.85)]">
                {cat.title}
              </span>
            </div>
          ))}
        </div>
      </div>
      </div>
      </div>
      <CollectionDetailModal
        collection={openCollection}
        quality={quality}
        currentTrackId={currentTrackId}
        onPlayTracks={(tracks, title, art, selectedTrack) => {
          setOpenCollection(null);
          if (!selectedTrack && (openCollection?.type === 'playlist' || openCollection?.type === 'chart')) {
            playMix(tracks, title, art ?? '');
          } else {
            onPlayAlbum(tracks, title, art);
          }
        }}
        onClose={() => setOpenCollection(null)}
      />
      {repeatList && (
        <RecentlyPlayedDialog title="On Repeat" tracks={repeatList} currentTrackId={currentTrackId}
          onClose={closeRepeat} onPlay={track => {
            const i = repeatList.indexOf(track);
            onPlayAlbum([...repeatList.slice(i), ...repeatList.slice(0, i)], 'On Repeat', track.artworkUrl);
            closeRepeat();
          }} />
      )}
      {showHistory && (
        <RecentlyPlayedDialog tracks={recentTracks} currentTrackId={currentTrackId} onClose={closeHistory}
          onPlay={(track) => {
            closeHistory();
            onPlayTrack({ ...track, quality, isLossless: quality === 'lossless' });
          }} />
      )}
      {menuTrack && typeof document !== 'undefined' && createPortal(
        <div className="fixed inset-0 z-[300] bg-black/35 backdrop-blur-[2px] veena-fade-in" onClick={() => setMenuTrack(null)}>
          <div
            className="absolute veena-liquid-sheet veena-sheet-in rounded-2xl p-2 space-y-0.5 w-56 shadow-2xl"
            style={{
              left: Math.max(12, Math.min(menuPos.x, window.innerWidth - 236)),
              top: Math.max(16, Math.min(menuPos.y, window.innerHeight - 210)),
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <button className="w-full text-left px-3 py-2 rounded-lg hover:bg-white/10 text-white text-sm" onClick={() => { onPlayTrack(menuTrack); setMenuTrack(null); }}>Play</button>
            <button className="w-full text-left px-3 py-2 rounded-lg hover:bg-white/10 text-white text-sm" onClick={() => { onAddToQueue?.(menuTrack); setMenuTrack(null); }}>Add to Queue (Last)</button>
            <button className="w-full text-left px-3 py-2 rounded-lg hover:bg-white/10 text-white text-sm" onClick={() => { onAddToLiked?.(menuTrack, true); setMenuTrack(null); }}>
              {likedIds.has(menuTrack.id) ? 'Already in Liked Songs' : 'Add to Liked Songs'}
            </button>
            <button className="w-full text-left px-3 py-2 rounded-lg hover:bg-white/10 text-white/50 text-sm" onClick={() => setMenuTrack(null)}>Cancel</button>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
}
