import AssistantButton from './AssistantButton';
import React, { useState, useEffect, useCallback, useRef } from 'react';
import { Play, Radio, Loader2, RefreshCw } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { Track, AudioQuality } from '@/types/music';
import {
  CURATED_TRACKS,
  CURATED_ALBUMS,
  saavnGetLaunchData,
  buildTrack,
  LIVE_RADIO_STATIONS,
  type SaavnCollectionItem,
  type SaavnLaunchData,
  type RadioStation,
  type SearchResult,
} from '@/services/musicApi';
import { loadListeningTaste, rankLaunchFeed } from '@/services/recommendationEngine';
import { recommendationWindow } from '@/services/musicRelevance';
import { getSelectedMusicLanguages } from '@/services/saavnApi';
import { CachedImage } from './ui/CachedImage';
import MarqueeText from './ui/MarqueeText';
import CollectionDetailModal from './CollectionDetailModal';

export type BrowseTabId = 'all' | 'charts' | 'playlists' | 'new' | 'radio';

interface BrowseViewProps {
  onPlayTrack: (track: Track) => void;
  onPlayAlbum: (tracks: Track[], title: string, artworkUrl?: string) => void;
  quality?: AudioQuality;
  currentTrackId?: string;
  initialFilter?: { filter: BrowseTabId; nonce: number } | null;
}

const filterValidCollections = (items?: SaavnCollectionItem[]) =>
  (items || []).filter(
    (c, idx, arr) =>
      c &&
      c.id &&
      c.artworkUrl &&
      (c.songCount === undefined || c.songCount > 0) &&
      arr.findIndex((x) => x.id === c.id) === idx
  );

export default function BrowseView({
  onPlayTrack,
  onPlayAlbum,
  quality = 'lossless',
  currentTrackId,
  initialFilter,
}: BrowseViewProps) {
  const [loadingSingles, setLoadingSingles] = useState(false);
  const [selectedFilter, setSelectedFilter] = useState<BrowseTabId>(initialFilter?.filter || 'all');
  const [launchData, setLaunchData] = useState<SaavnLaunchData | null>(() => {
    try {
      const langs = getSelectedMusicLanguages().join(',');
      const cached = localStorage.getItem(`veena_browse_${langs}`) ?? localStorage.getItem(`veena_launch_${langs}`);
      return cached ? JSON.parse(cached) : null;
    } catch {
      return null;
    }
  });
  const [loadingFeed, setLoadingFeed] = useState(false);
  const [feedError, setFeedError] = useState<string | null>(null);
  const radioStations = LIVE_RADIO_STATIONS;
  const [loadingSongId, setLoadingSongId] = useState<string | null>(null);
  const [openCollection, setOpenCollection] = useState<SaavnCollectionItem | null>(null);

  useEffect(() => {
    if (initialFilter?.filter) {
      setSelectedFilter(initialFilter.filter);
    }
  }, [initialFilter?.filter, initialFilter?.nonce]);

  const feedRequest = useRef(0);
  const loadBrowseFeeds = useCallback(async () => {
    const request = ++feedRequest.current;
    setLoadingFeed(true);
    setFeedError(null);
    try {
      const taste = await loadListeningTaste();
      const launch = await saavnGetLaunchData('high', [...taste.allowed].join(','));
      if (request !== feedRequest.current) return;
      if (launch) {
        const ranked = rankLaunchFeed(launch, taste);
        setLaunchData(ranked);
        try {
          localStorage.setItem(`veena_browse_${getSelectedMusicLanguages().join(',')}`, JSON.stringify(ranked));
        } catch {}
      } else {
        setFeedError('Unable to refresh live charts right now.');
      }
    } catch {
      if (request === feedRequest.current) setFeedError('Unable to refresh live charts right now.');
    } finally {
      if (request === feedRequest.current) setLoadingFeed(false);
    }
  }, []);

  useEffect(() => {
    void loadBrowseFeeds();
    let rotation = recommendationWindow();
    const onRefresh = (event: Event) => {
      if (!(event as CustomEvent<{ provisional?: boolean }>).detail?.provisional) void loadBrowseFeeds();
    };
    const onRotation = () => {
      if (document.hidden || rotation === recommendationWindow()) return;
      rotation = recommendationWindow();
      void loadBrowseFeeds();
    };
    const timer = window.setInterval(onRotation, 60_000);
    document.addEventListener('visibilitychange', onRotation);
    window.addEventListener('veena_languages_changed', onRefresh);
    window.addEventListener('veena_taste_updated', onRefresh);
    return () => {
      ++feedRequest.current;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onRotation);
      window.removeEventListener('veena_languages_changed', onRefresh);
      window.removeEventListener('veena_taste_updated', onRefresh);
    };
  }, [loadBrowseFeeds]);

  const FALLBACK_CHARTS = [
    { id: 'chart_global', title: 'Top 100: Global', subtitle: 'The most-played tracks right now worldwide', artworkUrl: 'https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600&h=600&fit=crop&q=90', color: 'from-[#FA2D48] to-[#9B51E0]' },
    { id: 'chart_usa', title: 'Top 100: USA', subtitle: 'Daily updated hits across America', artworkUrl: 'https://images.unsplash.com/photo-1508700115892-45ecd05ae2ad?w=600&h=600&fit=crop&q=90', color: 'from-[#007AFF] to-[#00F0FF]' },
    { id: 'chart_india', title: 'Top 100: India', subtitle: 'Trending Bollywood, Punjabi & Indie hits', artworkUrl: 'https://images.unsplash.com/photo-1511379938547-c1f69419868d?w=600&h=600&fit=crop&q=90', color: 'from-[#FF9500] to-[#FF2D55]' },
    { id: 'chart_uk', title: 'Top 100: UK', subtitle: 'Leading charts across the United Kingdom', artworkUrl: 'https://images.unsplash.com/photo-1493225457124-a3eb161ffa5f?w=600&h=600&fit=crop&q=90', color: 'from-[#5856D6] to-[#AF52DE]' },
  ];

  const liveCharts = filterValidCollections(launchData?.charts);
  const liveMixtapes = filterValidCollections(launchData?.playlists);
  const liveAlbums = filterValidCollections(launchData?.albums);
  const liveEditions = filterValidCollections(launchData?.trending);
  const liveTrendingSongs = (launchData?.trendingSongs || []).filter((s) => s && s.id && s.artworkUrl);

  const handlePlayTrendingSong = async (song: SearchResult) => {
    setLoadingSongId(song.id);
    try {
      const track = await buildTrack(song, 'lossless');
      onPlayTrack(track);
    } finally {
      setLoadingSongId(null);
    }
  };

  const handlePlayStation = (station: RadioStation) => {
    const radioTrack: Track = {
      id: station.id,
      title: station.name,
      artist: station.genre || 'Live Broadcast',
      album: station.description || 'Veena Live Radio',
      duration: 0,
      artworkUrl: station.artworkUrl,
      streamUrl: station.streamUrl,
      backupStreamUrls: station.backupStreamUrls,
      source: 'lossless',
      quality: 'high',
      formatBadge: station.bitrate ? `${station.bitrate}kbps LIVE` : 'LIVE',
    };
    onPlayTrack(radioTrack);
  };

  const tabs: Array<{ id: BrowseTabId; label: string }> = [
    { id: 'all', label: 'All Music' },
    { id: 'charts', label: 'Charts' },
    { id: 'playlists', label: 'Mixtapes' },
    { id: 'new', label: 'Fresh Releases' },
    { id: 'radio', label: 'Live Radio' },
  ];

  const shelfClass =
    'flex overflow-x-auto gap-3 sm:gap-3.5 md:gap-4 pb-2 scrollbar-none -mx-3 px-3 sm:mx-0 sm:px-0';

  return (
    <div className="h-full overflow-y-auto overflow-x-hidden overscroll-y-contain touch-pan-y px-3 sm:px-6 md:px-8 pt-4 short-land:pt-2 pb-[calc(10rem+env(safe-area-inset-bottom,0px))] short-land:pb-[calc(8.5rem+env(safe-area-inset-bottom,0px))] lg:pb-28 space-y-7 sm:space-y-9 short-land:space-y-4 max-w-[1600px] mx-auto">
      {/* HEADER */}
      <div className="flex items-start justify-between gap-3 pb-1">
        <div className="flex flex-col gap-1 short-land:flex-row short-land:items-baseline short-land:gap-3">
          <div className="flex items-center gap-1">
          <h1 className="text-2xl sm:text-3xl md:text-4xl short-land:text-xl font-extrabold tracking-tight text-white">
            Browse
          </h1>
          </div>
          <p className="text-xs md:text-sm text-white/50 font-medium">
            Global & regional charts, signature mixtapes, fresh releases, and live radio
          </p>
        </div>
        {loadingFeed && (
          <Loader2 size={16} className="text-[#FA2D48] animate-spin shrink-0 mt-1" />
        )}
        <AssistantButton />
      </div>

      {feedError && (
        <div className="flex items-center justify-between gap-3 px-4 py-3 rounded-2xl bg-rose-500/10 border border-rose-500/25">
          <p className="text-xs text-rose-200 font-medium">{feedError}</p>
          <button
            type="button"
            onClick={() => { void loadBrowseFeeds(); }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#FA2D48] text-white text-xs font-semibold active:scale-95 shrink-0"
          >
            <RefreshCw size={12} />
            Retry
          </button>
        </div>
      )}

      {/* FILTER TABS */}
      <div className="relative z-20 flex items-center gap-2 overflow-x-auto pb-1 scrollbar-none">
        {tabs.map((filter) => (
          <button
            type="button"
            key={filter.id}
            onClick={() => setSelectedFilter(filter.id)}
            className={cn(
              'px-4 py-2 short-land:py-1.5 rounded-full text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-all active:scale-95',
              selectedFilter === filter.id
                ? 'bg-[#FA2D48] text-white shadow-[0_4px_16px_rgba(250,45,72,0.45),inset_0_1px_1px_rgba(255,255,255,0.35)]'
                : 'bg-white/[0.08] border border-white/15 text-white/70 hover:text-white hover:bg-white/15 shadow-[0_4px_12px_rgba(0,0,0,0.3)]'
            )}
          >
            {filter.label}
          </button>
        ))}
      </div>

      {/* GLOBAL & REGIONAL CHARTS */}
      {(selectedFilter === 'all' || selectedFilter === 'charts') && (
        <div className="space-y-3.5">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-xl md:text-2xl short-land:text-base font-bold tracking-tight text-white min-w-0 flex-1 leading-tight">
              Global & Regional Charts
            </h2>
            <span className="text-xs text-white/40 whitespace-nowrap shrink-0">{liveCharts.length > 0 ? 'Live Feed' : 'Updated Daily'}</span>
          </div>

          <div className={shelfClass}>
            {liveCharts.length > 0
              ? liveCharts.slice(0, 12).map((chart) => (
                  <div
                    key={chart.id}
                    onClick={() => setOpenCollection(chart)}
                    className="group relative w-[150px] sm:w-[172px] md:w-[190px] short-land:w-[138px] flex-shrink-0 snap-start rounded-2xl overflow-hidden bg-[#121216]/90 border border-white/15 hover:border-white/30 transition-all cursor-pointer shadow-[0_12px_32px_rgba(0,0,0,0.5)]"
                  >
                    <div className="aspect-square relative overflow-hidden bg-white/[0.04]">
                      <CachedImage
                        src={chart.artworkUrl}
                        alt={chart.title}
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
                      />
                      <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-transparent to-transparent pointer-events-none" />
                    </div>
                    <div className="p-2.5 sm:p-3 space-y-0.5 bg-white/[0.02]">
                      <h3 className="text-xs font-bold text-white tracking-tight truncate group-hover:text-[#FA2D48] transition-colors">
                        {chart.title}
                      </h3>
                      <span className="block text-[11px] text-white/50 truncate">{chart.subtitle || 'Chart Mix'}</span>
                    </div>
                  </div>
                ))
              : FALLBACK_CHARTS.map((chart) => (
                  <div
                    key={chart.id}
                    onClick={() => {
                      const tracks = CURATED_TRACKS.map((t) => ({
                        ...t,
                        source: 'lossless' as const,
                        quality: 'lossless' as const,
                        isLossless: true,
                      } as Track));
                      onPlayAlbum(tracks, chart.title, chart.artworkUrl);
                    }}
                    className="group relative w-[150px] sm:w-[172px] md:w-[190px] short-land:w-[138px] flex-shrink-0 snap-start rounded-2xl overflow-hidden bg-[#121216]/90 border border-white/15 hover:border-white/30 transition-all cursor-pointer shadow-[0_12px_32px_rgba(0,0,0,0.5)]"
                  >
                    <div className="aspect-square relative overflow-hidden">
                      <CachedImage
                        src={chart.artworkUrl}
                        alt={chart.title}
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
                      />
                      <div className={cn('absolute inset-0 bg-gradient-to-t opacity-75 mix-blend-multiply', chart.color)} />
                      <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/20 to-transparent" />
                      <div className="absolute bottom-3 left-3 right-3">
                        <p className="text-[10px] font-bold uppercase tracking-wider text-white/75 mb-0.5">
                          Veena Chart
                        </p>
                        <h3 className="text-sm font-extrabold text-white tracking-tight">
                          {chart.title}
                        </h3>
                      </div>
                    </div>
                    <div className="p-2.5 sm:p-3 flex items-center justify-between bg-white/[0.02]">
                      <span className="text-[11px] text-white/55 truncate">{chart.subtitle}</span>
                    </div>
                  </div>
                ))}
          </div>
        </div>
      )}

      {/* SIGNATURE MIXTAPES */}
      {(selectedFilter === 'all' || selectedFilter === 'playlists') && (
        <div className="space-y-3.5">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-xl md:text-2xl short-land:text-base font-bold tracking-tight text-white min-w-0 flex-1 leading-tight">
              Signature Mixtapes
            </h2>
            <span className="text-xs text-white/40 whitespace-nowrap shrink-0">{liveMixtapes.length > 0 ? 'Editorial Picks' : 'Curated'}</span>
          </div>

          <div className={shelfClass}>
            {liveMixtapes.length > 0
              ? liveMixtapes.slice(0, 14).map((pl) => (
                  <div
                    key={pl.id}
                    onClick={() => setOpenCollection(pl)}
                    className="group cursor-pointer space-y-2 w-[138px] sm:w-[158px] md:w-[172px] short-land:w-[128px] flex-shrink-0 snap-start"
                  >
                    <div className="relative aspect-square rounded-xl overflow-hidden bg-[#121216] border border-white/10 shadow-lg">
                      <CachedImage
                        src={pl.artworkUrl}
                        alt={pl.title}
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                      />
                      <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                        <div className="w-10 h-10 rounded-full bg-[#FA2D48] text-white flex items-center justify-center shadow-lg">
                          <Play size={18} fill="currentColor" className="ml-0.5" />
                        </div>
                      </div>
                    </div>
                    <p className="text-xs font-semibold text-white truncate group-hover:text-[#FA2D48] transition-colors">
                      {pl.title}
                    </p>
                    <p className="text-[11px] text-white/50 truncate">{pl.subtitle || 'Signature Mix'}</p>
                  </div>
                ))
              : liveEditions.slice(0, 12).map((item) => (
                  <div
                    key={item.id}
                    onClick={() => setOpenCollection(item)}
                    className="group cursor-pointer space-y-2 w-[138px] sm:w-[158px] md:w-[172px] short-land:w-[128px] flex-shrink-0 snap-start"
                  >
                    <div className="relative aspect-square rounded-xl overflow-hidden bg-[#121216] border border-white/10 shadow-lg">
                      <CachedImage
                        src={item.artworkUrl}
                        alt={item.title}
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                      />
                    </div>
                    <p className="text-xs font-semibold text-white truncate group-hover:text-[#FA2D48] transition-colors">
                      {item.title}
                    </p>
                    <p className="text-[11px] text-white/50 truncate">{item.subtitle || 'Signature Mix'}</p>
                  </div>
                ))}
          </div>
        </div>
      )}

      {/* FRESH RELEASES */}
      {(selectedFilter === 'all' || selectedFilter === 'new') && (
        <div className="space-y-3.5">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-xl md:text-2xl short-land:text-base font-bold tracking-tight text-white min-w-0 flex-1 leading-tight">
              Fresh Releases
            </h2>
            {liveTrendingSongs.length > 0 && (
              <button
                type="button"
                disabled={loadingSingles}
                onClick={async () => {
                  if (loadingSingles) return;
                  setLoadingSingles(true);
                  try {
                    const built = await Promise.all(liveTrendingSongs.slice(0, 15).map((r) => buildTrack(r, quality)));
                    if (built.length) onPlayAlbum(built, 'Fresh Releases', built[0].artworkUrl);
                  } finally {
                    setLoadingSingles(false);
                  }
                }}
                className="min-h-[36px] px-2 -mr-2 flex items-center text-xs font-semibold text-[#FA2D48] hover:underline whitespace-nowrap shrink-0 disabled:opacity-60"
              >
                {loadingSingles ? 'Loading...' : 'Play All Singles'}
              </button>
            )}
          </div>

          <div className={shelfClass}>
            {liveAlbums.length > 0
              ? liveAlbums.slice(0, 12).map((album) => (
                  <div
                    key={album.id}
                    onClick={() => setOpenCollection(album)}
                    className="group cursor-pointer space-y-2 w-[138px] sm:w-[158px] md:w-[172px] short-land:w-[128px] flex-shrink-0 snap-start"
                  >
                    <div className="relative aspect-square rounded-xl overflow-hidden bg-[#121216] border border-white/10 shadow-lg">
                      <CachedImage
                        src={album.artworkUrl}
                        alt={album.title}
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                      />
                      <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                        <div className="w-10 h-10 rounded-full bg-[#FA2D48] text-white flex items-center justify-center shadow-lg">
                          <Play size={18} fill="currentColor" className="ml-0.5" />
                        </div>
                      </div>
                    </div>
                    <p className="text-xs font-semibold text-white truncate group-hover:text-[#FA2D48] transition-colors">
                      {album.title}
                    </p>
                    <p className="text-[11px] text-white/50 truncate">{album.subtitle || 'Album'}</p>
                  </div>
                ))
              : CURATED_ALBUMS.map((album) => (
                  <div
                    key={album.id}
                    onClick={() => {
                      const matched = CURATED_TRACKS.filter(
                        (t) => t.artist.toLowerCase().includes(album.artist.toLowerCase()) || t.album.toLowerCase().includes(album.title.toLowerCase())
                      );
                      const tracks = (matched.length > 0 ? matched : CURATED_TRACKS.slice(0, 4)) as Track[];
                      onPlayAlbum(tracks, album.title, album.artworkUrl);
                    }}
                    className="group cursor-pointer space-y-2 w-[138px] sm:w-[158px] md:w-[172px] short-land:w-[128px] flex-shrink-0 snap-start"
                  >
                    <div className="relative aspect-square rounded-xl overflow-hidden bg-[#121216] border border-white/10 shadow-lg">
                      <CachedImage
                        src={album.artworkUrl}
                        alt={album.title}
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                      />
                      <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                        <div className="w-10 h-10 rounded-full bg-[#FA2D48] text-white flex items-center justify-center shadow-lg">
                          <Play size={18} fill="currentColor" className="ml-0.5" />
                        </div>
                      </div>
                    </div>
                    <p className="text-xs font-semibold text-white truncate group-hover:text-[#FA2D48] transition-colors">
                      {album.title}
                    </p>
                    <p className="text-[11px] text-white/50 truncate">{album.artist}</p>
                  </div>
                ))}
          </div>

          {liveTrendingSongs.length > 0 && (
            <div className="space-y-2.5 pt-2">
              <h3 className="text-sm font-bold uppercase tracking-wider text-white/60">
                Hot Singles & Trending Drops
              </h3>
              <div className={shelfClass}>
                {liveTrendingSongs.slice(0, 14).map((song) => {
                  const busy = loadingSongId === song.id;
                  return (
                    <div
                      key={song.id}
                      onClick={() => void handlePlayTrendingSong(song)}
                      className="group cursor-pointer space-y-2 w-[132px] sm:w-[148px] short-land:w-[120px] flex-shrink-0 snap-start"
                    >
                      <div className="relative aspect-square rounded-xl overflow-hidden bg-black/40 border border-white/10 shadow-lg">
                        <CachedImage
                          src={song.artworkUrl}
                          alt={song.title}
                          className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                        />
                        <div className={cn(
                          'absolute inset-0 bg-black/45 flex items-center justify-center transition-opacity',
                          busy ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
                        )}>
                          <div className="w-9 h-9 rounded-full bg-[#FA2D48] text-white flex items-center justify-center shadow-lg">
                            {busy ? <Loader2 size={16} className="animate-spin" /> : <Play size={16} fill="currentColor" className="ml-0.5" />}
                          </div>
                        </div>
                      </div>
                      {currentTrackId === song.id ? (
                        <MarqueeText
                          as="p"
                          text={song.title}
                          active
                          className="text-xs font-semibold text-[#FA2D48]"
                        />
                      ) : (
                        <p className="truncate text-xs font-semibold text-white group-hover:text-[#FA2D48] transition-colors">
                          {song.title}
                        </p>
                      )}
                      {currentTrackId === song.id ? (
                        <MarqueeText
                          as="p"
                          text={song.artist}
                          active
                          className="text-[11px] text-white/50"
                        />
                      ) : (
                        <p className="truncate text-[11px] text-white/50">
                          {song.artist}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* SOUNDSCAPE EDITIONS (Live Trending Playlists) */}
      {selectedFilter === 'all' && liveEditions.length > 0 && (
        <div className="space-y-3.5">
          <h2 className="text-xl md:text-2xl short-land:text-base font-bold tracking-tight text-white">
            Soundscape Editions
          </h2>
          <div className={shelfClass}>
            {liveEditions.slice(0, 12).map((item) => (
              <div
                key={item.id}
                onClick={() => setOpenCollection(item)}
                className="group cursor-pointer space-y-2 w-[138px] sm:w-[158px] md:w-[172px] short-land:w-[128px] flex-shrink-0 snap-start"
              >
                <div className="relative aspect-square rounded-xl overflow-hidden bg-black/40 border border-white/10 shadow-lg">
                  <CachedImage
                    src={item.artworkUrl}
                    alt={item.title}
                    className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                  />
                  <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                    <div className="w-10 h-10 rounded-full bg-[#FA2D48] text-white flex items-center justify-center shadow-lg">
                      <Play size={18} fill="currentColor" className="ml-0.5" />
                    </div>
                  </div>
                </div>
                <p className="text-xs font-semibold text-white truncate group-hover:text-[#FA2D48] transition-colors">
                  {item.title}
                </p>
                <p className="text-[11px] text-white/50 truncate">{item.subtitle || 'Curated Mix'}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* LIVE RADIO STATIONS */}
      {(selectedFilter === 'all' || selectedFilter === 'radio') && radioStations.length > 0 && (
        <div className="space-y-3.5 pb-4">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 min-w-0 flex-1">
              <Radio size={18} className="text-[#FA2D48] shrink-0" />
              <h2 className="text-xl md:text-2xl short-land:text-base font-bold tracking-tight text-white leading-tight">
                Live Stations
              </h2>
            </div>
            <span className="text-xs text-white/40 whitespace-nowrap shrink-0">Live FM</span>
          </div>

          <div className={shelfClass}>
            {radioStations.map((station) => (
              <div
                key={station.id}
                onClick={() => handlePlayStation(station)}
                className="group mr-2.5 last:mr-0 cursor-pointer space-y-2 w-[144px] sm:w-[164px] short-land:w-[132px] flex-shrink-0 snap-start"
              >
                <div className="relative w-full shrink-0 rounded-2xl overflow-hidden bg-[#0D0D10] border border-white/10 shadow-lg before:block before:pt-[100%]">
                  {station.artworkUrl ? (
                    <CachedImage
                      src={station.artworkUrl}
                      alt={station.name}
                      className="absolute inset-0 h-full w-full object-cover group-hover:scale-105 transition-transform"
                    />
                  ) : (
                    <div className="absolute inset-0 flex items-center justify-center bg-[#1B1116] text-[#FA2D48]" aria-hidden="true">
                      <Radio size={32} />
                    </div>
                  )}
                  <div className="absolute top-2 left-2 px-2 py-0.5 rounded-full bg-black/70 border border-white/10 text-[9px] font-semibold uppercase tracking-wider text-white/85 flex items-center gap-1 shadow">
                    <span className="w-1 h-1 rounded-full bg-[#FA2D48]" />
                    LIVE
                  </div>
                  <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                    <div className="w-10 h-10 rounded-full bg-[#FA2D48] text-white flex items-center justify-center shadow-lg">
                      <Play size={18} fill="currentColor" className="ml-0.5" />
                    </div>
                  </div>
                </div>
                {currentTrackId === station.id ? (
                  <MarqueeText
                    as="p"
                    text={station.name}
                    active
                    className="text-xs font-semibold text-[#FA2D48]"
                  />
                ) : (
                  <p className="truncate text-xs font-semibold text-white group-hover:text-[#FA2D48] transition-colors">
                    {station.name}
                  </p>
                )}
                {currentTrackId === station.id ? (
                  <MarqueeText
                    as="p"
                    text={station.genre}
                    active
                    className="text-[11px] text-white/50"
                  />
                ) : (
                  <p className="truncate text-[11px] text-white/50">
                    {station.genre}
                  </p>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      <CollectionDetailModal
        collection={openCollection}
        quality={quality}
        currentTrackId={currentTrackId}
        onPlayTracks={(tracks, title, art) => {
          setOpenCollection(null);
          onPlayAlbum(tracks, title, art);
        }}
        onClose={() => setOpenCollection(null)}
      />
    </div>
  );
}
