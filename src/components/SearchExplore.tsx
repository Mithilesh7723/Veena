import React, { useState, useEffect, useRef } from 'react';
import { Search, X, Loader2, Play, ListPlus, TrendingUp, Disc3, User2, ListMusic, Film } from 'lucide-react';
import { cn } from '@/lib/utils';
import {
  searchAll,
  searchInnerTube,
  saavnSearchAlbums,
  saavnSearchPlaylists,
  saavnSearchArtists,
  saavnTopSearches,
  saavnGetSongDetails,
  fetchRichSuggestions,
  buildArtistMixTracks,
  upgradeArtworkUrl,
  APPLE_CATEGORIES,
  type SearchResult,
  type SaavnCollectionItem,
  type RichSuggestion,
} from '@/services/musicApi';
import type { AudioQuality, Track } from '@/types/music';
import { hapticMedium, hapticSelection } from '@/services/haptics';
import { registerBackHandler } from '@/services/backHandler';
import { CachedImage } from './ui/CachedImage';
import MarqueeText from './ui/MarqueeText';
import CollectionDetailModal from './CollectionDetailModal';

interface SearchExploreProps {
  quality: AudioQuality;
  currentTrackId?: string;
  onSelectTrack: (result: SearchResult, results?: SearchResult[], mode?: 'smart_insert' | 'replace') => void;
  onPlayAlbum?: (tracks: Track[], title: string, artworkUrl?: string) => void;
  onAddToQueue?: (result: SearchResult) => void;
  onPlayNext?: (result: SearchResult) => void;
  onAddToLiked?: (result: SearchResult) => void;
  className?: string;
}

type SearchTab = 'all' | 'songs' | 'albums' | 'playlists' | 'artists' | 'videos';

export default function SearchExplore({
  quality,
  currentTrackId,
  onSelectTrack,
  onPlayAlbum,
  onAddToQueue,
  onPlayNext,
  onAddToLiked,
  className,
}: SearchExploreProps) {
  const [query, setQuery] = useState('');
  const [activeTab, setActiveTab] = useState<SearchTab>('all');
  const [results, setResults] = useState<SearchResult[]>([]);
  const [videoResults, setVideoResults] = useState<SearchResult[]>([]);
  const [albums, setAlbums] = useState<SaavnCollectionItem[]>([]);
  const [playlists, setPlaylists] = useState<SaavnCollectionItem[]>([]);
  const [artists, setArtists] = useState<SaavnCollectionItem[]>([]);
  const [topSearches, setTopSearches] = useState<string[]>([]);
  const [suggestions, setSuggestions] = useState<RichSuggestion[]>([]);
  const [showSuggestions, setShowSuggestions] = useState(false);

  const [isSearching, setIsSearching] = useState(false);
  const [loadingArtistMix, setLoadingArtistMix] = useState(false);
  const [langVersion, setLangVersion] = useState(0);
  const [addedIds, setAddedIds] = useState<Set<string>>(new Set());
  const [menu, setMenu] = useState<SearchResult | null>(null);
  const [menuPos, setMenuPos] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [openCollection, setOpenCollection] = useState<SaavnCollectionItem | null>(null);

  const inputRef = useRef<HTMLInputElement>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const suggestDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const suggestSeqRef = useRef(0);
  const searchSeqRef = useRef(0);

  const commitSearchText = (text: string) => {
    const clean = text.trim();
    setShowSuggestions(false);
    setSuggestions([]);
    if (clean !== query) {
      setQuery(clean);
    }
    inputRef.current?.blur();
  };

  useEffect(() => {
    if (!menu) return;
    return registerBackHandler(() => {
      setMenu(null);
      return true;
    }, 300);
  }, [menu]);

  // Fetch trending queries & reload when Preferred Languages change
  useEffect(() => {
    saavnTopSearches().then((items) => {
      if (items.length > 0) setTopSearches(items);
    });
  }, [langVersion]);

  useEffect(() => {
    const onLangChanged = () => setLangVersion((v) => v + 1);
    window.addEventListener('veena_languages_changed', onLangChanged);
    return () => window.removeEventListener('veena_languages_changed', onLangChanged);
  }, []);

  // Ultra-fast rich visual autocomplete (~45ms) with AbortController cancellation
  useEffect(() => {
    if (suggestDebounceRef.current) clearTimeout(suggestDebounceRef.current);
    const trimmed = query.trim();
    if (!trimmed) {
      suggestSeqRef.current += 1;
      setSuggestions([]);
      return;
    }
    const seq = ++suggestSeqRef.current;
    const controller = new AbortController();
    suggestDebounceRef.current = setTimeout(async () => {
      try {
        const list = await fetchRichSuggestions(trimmed, controller.signal);
        if (!controller.signal.aborted && suggestSeqRef.current === seq) {
          setSuggestions(list);
        }
      } catch {
        if (!controller.signal.aborted && suggestSeqRef.current === seq) {
          setSuggestions([]);
        }
      }
    }, 45);
    return () => {
      controller.abort();
      if (suggestDebounceRef.current) clearTimeout(suggestDebounceRef.current);
    };
  }, [query]);

  // Big-Giant 2-Stage Progressive Search:
  // 1) Fire song search FIRST (210ms debounce, >=2 chars) so CapacitorHttp socket pool stays unclogged.
  // 2) Only after primary songs render (or when user clicks Albums/Playlists/Artists tabs), hydrate collections!
  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      searchSeqRef.current += 1;
      if (!trimmed) {
        setResults([]);
        setVideoResults([]);
        setAlbums([]);
        setPlaylists([]);
        setArtists([]);
      }
      setIsSearching(false);
      return;
    }

    const seq = ++searchSeqRef.current;
    const controller = new AbortController();
    setIsSearching(true);
    setVideoResults([]);
    let secondaryTimer: ReturnType<typeof setTimeout> | null = null;

    debounceRef.current = setTimeout(() => {
      searchAll(trimmed, quality, controller.signal)
        .then((songsRes) => {
          if (controller.signal.aborted || searchSeqRef.current !== seq) return;
          setResults(songsRes);
          setIsSearching(false);

          // Stage 2: hydrate Albums / Playlists / Artists cleanly after primary songs settle
          secondaryTimer = setTimeout(() => {
            if (controller.signal.aborted || searchSeqRef.current !== seq) return;
            saavnSearchAlbums(trimmed, 8, controller.signal).then((albRes) => {
              if (!controller.signal.aborted && searchSeqRef.current === seq) setAlbums(albRes);
            });
            saavnSearchPlaylists(trimmed, 8, controller.signal).then((plRes) => {
              if (!controller.signal.aborted && searchSeqRef.current === seq) setPlaylists(plRes);
            });
            saavnSearchArtists(trimmed, 6, controller.signal).then((artRes) => {
              if (!controller.signal.aborted && searchSeqRef.current === seq) setArtists(artRes);
            });
          }, 90);
        })
        .catch((err) => {
          if (err?.name !== 'AbortError') console.error('[Search] Error:', err);
          if (!controller.signal.aborted && searchSeqRef.current === seq) setIsSearching(false);
        });
    }, 210);

    return () => {
      controller.abort();
      if (debounceRef.current) clearTimeout(debounceRef.current);
      if (secondaryTimer) clearTimeout(secondaryTimer);
    };
  }, [query, quality, langVersion]);

  // Lazy-fetch InnerTube videos with AbortController when YouTube Audio tab is active
  useEffect(() => {
    const trimmed = query.trim();
    if (activeTab !== 'videos' || !trimmed) return;
    const seq = searchSeqRef.current;
    const controller = new AbortController();
    setIsSearching(true);
    searchInnerTube(trimmed, controller.signal)
      .then((res) => {
        if (!controller.signal.aborted && searchSeqRef.current === seq) {
          setVideoResults(res);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setIsSearching(false);
      });
    return () => {
      controller.abort();
    };
  }, [activeTab, query]);

  const handlePlayArtistMix = async (artist: SaavnCollectionItem, e: React.MouseEvent) => {
    e.stopPropagation();
    if (loadingArtistMix) return;
    hapticMedium();
    setLoadingArtistMix(true);
    try {
      const mix = await buildArtistMixTracks(artist.id, quality);
      if (mix.length > 0) {
        onSelectTrack(mix[0], mix, 'replace');
      } else if (results.length > 0) {
        onSelectTrack(results[0], results, 'replace');
      }
    } finally {
      setLoadingArtistMix(false);
    }
  };

  const handlePickSuggestion = async (sug: RichSuggestion | string) => {
    hapticSelection();
    if (typeof sug === 'string') {
      commitSearchText(sug);
      return;
    }
    if (sug.type === 'artist' || sug.type === 'album' || sug.type === 'playlist') {
      setShowSuggestions(false);
      setSuggestions([]);
      inputRef.current?.blur();
      const col = sug.collection
        ? { ...sug.collection, artworkUrl: upgradeArtworkUrl(sug.collection.artworkUrl || sug.artworkUrl) }
        : {
            id: sug.id.replace(/^(art|alb|pl)_/, ''),
            type: sug.type,
            title: sug.title,
            subtitle: sug.subtitle || '',
            artworkUrl: upgradeArtworkUrl(sug.artworkUrl),
          };
      setOpenCollection(col);
      return;
    }
    commitSearchText(sug.title);
    if (sug.type === 'song') {
      try {
        const exact = await saavnGetSongDetails(sug.id, quality);
        if (exact) {
          onSelectTrack(exact, undefined, 'smart_insert');
          return;
        }
        const candidates = await searchAll(sug.title, quality);
        if (candidates.length > 0) {
          onSelectTrack(candidates[0], candidates, 'smart_insert');
        }
      } catch (_) {}
    }
  };

  const topResult = results[0];
  const primaryArtist = artists[0];
  const artistMatchesQuery =
    !!primaryArtist &&
    (primaryArtist.title.toLowerCase().includes(query.trim().toLowerCase()) ||
      query.trim().toLowerCase().includes(primaryArtist.title.toLowerCase().split(' ')[0] || ''));

  const displaySongs = activeTab === 'videos' ? videoResults : results;
  const hasAnyResults =
    displaySongs.length > 0 || albums.length > 0 || playlists.length > 0 || artists.length > 0;

  return (
    <div
      className={cn(
        'h-full overflow-y-auto overflow-x-hidden overscroll-y-contain touch-pan-y px-3 sm:px-6 md:px-8 py-4 sm:py-6 short-land:py-2 pb-[calc(10rem+env(safe-area-inset-bottom,0px))] short-land:pb-[calc(8.5rem+env(safe-area-inset-bottom,0px))] lg:pb-28 space-y-6 sm:space-y-8 short-land:space-y-3 max-w-[1600px] mx-auto',
        className
      )}
    >
      {/* ========================================================= */}
      {/* HEADER & SEARCH BAR + AUTOCOMPLETE */}
      {/* ========================================================= */}
      <div className="space-y-4 short-land:space-y-2 relative z-20">
        <h1 className="text-2xl sm:text-3xl md:text-4xl short-land:text-xl font-extrabold tracking-tight text-white">
          Search
        </h1>

        <div className="relative">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              hapticSelection();
              commitSearchText(query);
            }}
            className="flex items-center gap-3 w-full px-4 py-3 sm:py-3.5 short-land:py-2 rounded-2xl bg-[#0C0C10]/90 border border-white/20 focus-within:border-white/40 focus-within:bg-[#121218] transition-colors shadow-[0_12px_40px_rgba(0,0,0,0.6),inset_0_1px_1.5px_rgba(255,255,255,0.22)]"
          >
            <Search size={18} className="text-white/50 flex-shrink-0" />
            <input
              ref={inputRef}
              type="text"
              enterKeyHint="search"
              value={query}
              onFocus={() => setShowSuggestions(true)}
              onBlur={() => setTimeout(() => setShowSuggestions(false), 150)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  commitSearchText(query);
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  setShowSuggestions(false);
                  inputRef.current?.blur();
                }
              }}
              onChange={(e) => {
                setQuery(e.target.value);
                setShowSuggestions(true);
              }}
              placeholder="Artists, Songs, Albums, or Playlists"
              className="w-full bg-transparent text-sm md:text-base text-white placeholder-white/40 outline-none font-medium"
            />
            {query && (
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  setSuggestions([]);
                  setShowSuggestions(false);
                  inputRef.current?.focus();
                }}
                className="w-9 h-9 -mr-1.5 rounded-full flex items-center justify-center text-white/70 hover:text-white transition-colors"
                aria-label="Clear search"
              >
                <span className="w-6 h-6 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center">
                  <X size={14} />
                </span>
              </button>
            )}
            {isSearching && <Loader2 size={16} className="text-[#FA2D48] animate-spin flex-shrink-0" />}
          </form>

          {/* Compact Autocomplete Dropdown (Pure Search Suggestions, Max 5 Rows) */}
          {showSuggestions && query.trim() && suggestions.length > 0 && (
            <div className="absolute left-0 right-0 top-full mt-1.5 rounded-2xl veena-liquid-sheet overflow-hidden divide-y divide-white/[0.06] z-30 max-h-[250px] overflow-y-auto">
              {suggestions.slice(0, 5).map((sug) => {
                const typeHint =
                  sug.type === 'artist'
                    ? 'Artist'
                    : sug.type === 'album'
                      ? 'Album'
                      : sug.type === 'playlist'
                        ? 'Playlist'
                        : sug.type === 'song'
                          ? 'Song'
                          : '';
                return (
                  <button
                    key={`${sug.type}_${sug.id}`}
                    type="button"
                    onPointerDown={(e) => {
                      e.preventDefault();
                      handlePickSuggestion(sug);
                    }}
                    className="w-full flex items-center gap-2.5 px-3.5 py-2 text-left hover:bg-white/[0.08] transition-colors"
                  >
                    {sug.artworkUrl ? (
                      <div
                        className={cn(
                          'w-7 h-7 overflow-hidden bg-black/40 shrink-0 border border-white/10',
                          sug.type === 'artist' ? 'rounded-full' : 'rounded-md'
                        )}
                      >
                        <CachedImage
                          src={upgradeArtworkUrl(sug.artworkUrl)}
                          alt={sug.title}
                          loading="eager"
                          className="w-full h-full object-cover"
                          fallbackIconSize={12}
                        />
                      </div>
                    ) : (
                      <div className="w-7 h-7 rounded-full bg-white/[0.06] flex items-center justify-center shrink-0 border border-white/10">
                        {sug.type === 'artist' ? (
                          <User2 size={13} className="text-white/60" />
                        ) : (
                          <Search size={13} className="text-white/50" />
                        )}
                      </div>
                    )}

                    <div className="min-w-0 flex-1 flex items-baseline gap-1.5">
                      <span className="text-xs sm:text-sm font-medium text-white truncate">
                        {sug.title}
                      </span>
                      {typeHint && (
                        <span className="text-[11px] text-white/40 shrink-0">
                          · {typeHint}
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Search Category Filter Tabs */}
        {query.trim() && (
          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 scrollbar-none">
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'songs', label: 'Songs' },
                { id: 'artists', label: 'Artists' },
                { id: 'albums', label: 'Albums' },
                { id: 'playlists', label: 'Playlists' },
                { id: 'videos', label: 'YouTube Audio' },
              ] as { id: SearchTab; label: string }[]
            ).map((tab) => (
              <button
                key={tab.id}
                onClick={() => {
                  hapticSelection();
                  setActiveTab(tab.id);
                }}
                className={cn(
                  'min-h-[36px] px-3.5 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap transition-all active:scale-95',
                  activeTab === tab.id
                    ? 'bg-[#FA2D48] text-white shadow-[0_2px_12px_rgba(250,45,72,0.4)]'
                    : 'bg-white/[0.08] text-white/65 hover:text-white border border-white/10'
                )}
              >
                {tab.label}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* ========================================================= */}
      {/* EMPTY STATE: TRENDING SEARCHES & CATEGORIES */}
      {/* ========================================================= */}
      {!query && (
        <div className="space-y-6 short-land:space-y-3 pb-8">
          {topSearches.length > 0 && (
            <div className="space-y-2.5">
              <div className="flex items-center gap-2">
                <TrendingUp size={15} className="text-[#FA2D48]" />
                <h2 className="text-sm font-bold tracking-wider uppercase text-white/70">
                  Trending Now
                </h2>
              </div>
              <div className="flex flex-wrap gap-2">
                {topSearches.map((term) => (
                  <button
                    key={term}
                    onClick={() => handlePickSuggestion(term)}
                    className="min-h-[36px] px-3.5 py-1.5 rounded-full bg-white/[0.07] hover:bg-white/[0.14] border border-white/15 text-xs font-medium text-white/85 active:scale-95 transition-all"
                  >
                    {term}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="space-y-3">
            <h2 className="text-xl md:text-2xl short-land:text-base font-bold tracking-tight text-white">
              Browse Categories
            </h2>
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 xl:grid-cols-8 short-land:grid-cols-4 gap-2.5 sm:gap-3 short-land:gap-2">
              {APPLE_CATEGORIES.map((cat) => (
                <div
                  key={cat.id}
                  onClick={() => handlePickSuggestion(cat.title)}
                  className="group relative h-24 sm:h-28 short-land:h-16 rounded-2xl p-3 sm:p-4 short-land:p-2.5 flex flex-col justify-between cursor-pointer overflow-hidden bg-[#141418] border border-white/15 shadow-[0_8px_24px_rgba(0,0,0,0.4)] hover:border-white/30 active:scale-95 transition-all"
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
      )}

      {/* ========================================================= */}
      {/* ACTIVE SEARCH RESULTS */}
      {/* ========================================================= */}
      {query && hasAnyResults && (
        <div className="space-y-6 pb-12">
          {/* ALL TAB: Artist Essentials Mix Hero + Top Song */}
          {activeTab === 'all' && (artistMatchesQuery || topResult) && (
            <div className="grid grid-cols-1 md:grid-cols-2 short-land:grid-cols-2 gap-3.5">
              {/* Matching Artist Hero + Auto-Queue Mix Card */}
              {primaryArtist && artistMatchesQuery && (
                <div
                  onClick={() => {
                    hapticSelection();
                    setOpenCollection(primaryArtist);
                  }}
                  className="group relative flex items-center gap-4 p-4 short-land:p-3 rounded-2xl bg-gradient-to-br from-[#FA2D48]/15 via-[#0E0E13] to-[#0B0B0F] border border-[#FA2D48]/30 cursor-pointer hover:border-[#FA2D48]/60 transition-colors shadow-[0_12px_40px_rgba(0,0,0,0.6)]"
                >
                  <div className="w-20 h-20 sm:w-24 sm:h-24 short-land:w-16 short-land:h-16 rounded-full overflow-hidden flex-shrink-0 bg-black/50 border border-white/20 shadow-xl">
                    <CachedImage
                      src={
                        primaryArtist.artworkUrl && !/share-image|default/i.test(primaryArtist.artworkUrl)
                          ? primaryArtist.artworkUrl
                          : (topResult?.artworkUrl || primaryArtist.artworkUrl)
                      }
                      alt={primaryArtist.title}
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                    />
                  </div>
                  <div className="flex-1 min-w-0 space-y-1.5">
                    <span className="text-[10px] font-bold tracking-wider uppercase text-[#FA2D48]">
                      Artist Essentials Mix
                    </span>
                    <MarqueeText
                      as="h3"
                      text={primaryArtist.title}
                      active={loadingArtistMix}
                      className="text-lg sm:text-xl short-land:text-base font-extrabold text-white"
                    />
                    <div className="flex items-center gap-2 pt-0.5">
                      <button
                        onClick={(e) => handlePlayArtistMix(primaryArtist, e)}
                        className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#FA2D48] hover:bg-[#ff3b53] text-white text-xs font-bold shadow-md active:scale-95 transition-all whitespace-nowrap shrink-0"
                      >
                        {loadingArtistMix ? (
                          <Loader2 size={12} className="animate-spin shrink-0" />
                        ) : (
                          <Play size={12} fill="currentColor" className="shrink-0" />
                        )}
                        <span>Play Mix</span>
                      </button>
                      <span className="text-[11px] text-white/50 whitespace-nowrap">Artist Mix</span>
                    </div>
                  </div>
                </div>
              )}

              {/* Top Matching Song Card */}
              {topResult && (
                <div
                  onClick={() => onSelectTrack(topResult, results)}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setMenuPos({ x: e.clientX, y: e.clientY });
                    setMenu(topResult);
                  }}
                  className="group relative flex items-center gap-4 p-4 short-land:p-3 rounded-2xl bg-[#111115]/95 border border-white/15 cursor-pointer hover:border-white/30 transition-colors shadow-[0_12px_40px_rgba(0,0,0,0.6),inset_0_1px_1.5px_rgba(255,255,255,0.2)]"
                >
                  <div className="relative w-20 h-20 sm:w-24 sm:h-24 short-land:w-16 short-land:h-16 rounded-xl overflow-hidden flex-shrink-0 bg-black/40 shadow-xl">
                    <CachedImage
                      src={topResult.artworkUrl}
                      alt={topResult.title}
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                    />
                    <div className="absolute inset-0 bg-black/30 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                      <div className="w-10 h-10 rounded-full bg-[#FA2D48] text-white flex items-center justify-center shadow-xl">
                        <Play size={18} fill="currentColor" className="ml-0.5" />
                      </div>
                    </div>
                  </div>
                  <div className="flex-1 min-w-0 space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="text-[10px] font-semibold text-white/50 uppercase tracking-wider">
                        Top Song
                      </span>
                      {topResult.isExplicit && <span className="apple-badge-explicit">E</span>}
                    </div>
                    <MarqueeText
                      as="h3"
                      text={topResult.title}
                      active={currentTrackId === topResult.id}
                      className={cn(
                        'text-base sm:text-xl short-land:text-sm font-bold transition-colors',
                        currentTrackId === topResult.id ? 'text-[#FA2D48]' : 'text-white group-hover:text-[#FA2D48]'
                      )}
                    />
                    <MarqueeText
                      as="p"
                      text={topResult.artist}
                      active={currentTrackId === topResult.id}
                      className="text-xs sm:text-sm font-medium text-white/60"
                    />
                    <p className="text-[11px] text-white/40 truncate">{topResult.album}</p>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* SONGS / VIDEOS LIST */}
          {(activeTab === 'all' || activeTab === 'songs' || activeTab === 'videos') && displaySongs.length > 0 && (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-3">
                <h2 className="text-sm font-bold tracking-wider text-white/50 uppercase flex items-center gap-1.5 min-w-0 flex-1">
                  {activeTab === 'videos' && <Film size={14} className="text-[#FA2D48] shrink-0" />}
                  <span>{activeTab === 'videos' ? 'YouTube Music Audio' : 'Songs'}</span>
                </h2>
                <button
                  onClick={() => onSelectTrack(displaySongs[0], displaySongs, 'replace')}
                  className="text-xs font-semibold text-[#FA2D48] hover:underline whitespace-nowrap shrink-0"
                >
                  Play All ({displaySongs.length})
                </button>
              </div>
              <div className="space-y-1 bg-[#111115]/95 rounded-2xl p-2 border border-white/15 divide-y divide-white/[0.06] shadow-[0_12px_36px_rgba(0,0,0,0.55)]">
                {displaySongs.map((result) => {
                  const isCurrent = currentTrackId === result.id;
                  return (
                  <div
                    key={result.id}
                    onClick={() => onSelectTrack(result, displaySongs)}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      setMenuPos({ x: e.clientX, y: e.clientY });
                      setMenu(result);
                    }}
                    className="veena-list-row flex items-center gap-3.5 p-2.5 rounded-xl hover:bg-white/[0.06] cursor-pointer transition-colors group"
                  >
                    <div className="relative w-11 h-11 rounded-lg overflow-hidden flex-shrink-0 bg-black/40">
                      <CachedImage src={result.artworkUrl} alt={result.title} className="w-full h-full object-cover" />
                      <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                        <Play size={16} fill="white" className="text-white ml-0.5" />
                      </div>
                    </div>
                    <div className="flex-1 min-w-0 space-y-0.5">
                      <div className="flex items-center gap-1.5 min-w-0">
                        {isCurrent ? (
                          <MarqueeText
                            as="p"
                            text={result.title}
                            active
                            containerClassName="flex-1 min-w-0"
                            className="text-sm font-semibold text-[#FA2D48]"
                          />
                        ) : (
                          <p className="flex-1 min-w-0 truncate text-sm font-semibold text-white group-hover:text-[#FA2D48] transition-colors">
                            {result.title}
                          </p>
                        )}
                        {result.isExplicit && <span className="apple-badge-explicit shrink-0">E</span>}
                      </div>
                      {isCurrent ? (
                        <MarqueeText
                          as="p"
                          text={`${result.artist}${result.album ? ` · ${result.album}` : ''}`}
                          active
                          className="text-xs text-white/50"
                        />
                      ) : (
                        <p className="truncate text-xs text-white/50">
                          {`${result.artist}${result.album ? ` · ${result.album}` : ''}`}
                        </p>
                      )}
                    </div>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        setAddedIds((prev) => {
                          const n = new Set(prev);
                          n.add(result.id);
                          return n;
                        });
                        onAddToQueue?.(result);
                      }}
                      className={cn(
                        'p-2 rounded-full bg-white/10 hover:bg-white/20 transition-colors flex-shrink-0 active:scale-90',
                        addedIds.has(result.id) ? 'text-[#FA2D48]' : 'text-white/70 hover:text-white'
                      )}
                      aria-label="Add to queue"
                    >
                      <ListPlus size={14} />
                    </button>
                    {result.duration > 0 && (
                      <span className="w-11 text-right text-white/40 font-mono text-xs tabular-nums pr-1 flex-shrink-0">
                        {Math.floor(result.duration / 60)}:{(result.duration % 60).toString().padStart(2, '0')}
                      </span>
                    )}
                  </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* ARTISTS */}
          {(activeTab === 'all' || activeTab === 'artists') && artists.length > 0 && (
            <div className="space-y-2.5">
              <h2 className="text-sm font-bold tracking-wider text-white/50 uppercase flex items-center gap-1.5">
                <User2 size={14} />
                <span>Artists</span>
              </h2>
              <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-5 short-land:grid-cols-4 gap-3">
                {artists.map((art) => (
                  <div
                    key={art.id}
                    onClick={() => {
                      hapticSelection();
                      setOpenCollection(art);
                    }}
                    className="group p-3 rounded-2xl bg-black/40 border border-white/10 hover:border-white/25 text-center space-y-2 cursor-pointer transition-all active:scale-95"
                  >
                    <div className="w-20 h-20 mx-auto rounded-full overflow-hidden bg-white/5 border border-white/15">
                      <CachedImage src={art.artworkUrl} alt={art.title} className="w-full h-full object-cover" />
                    </div>
                    <p className="text-xs font-bold text-white truncate">{art.title}</p>
                    <p className="text-[10px] text-white/40 truncate">Artist Mix</p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* ALBUMS */}
          {(activeTab === 'all' || activeTab === 'albums') && albums.length > 0 && (
            <div className="space-y-2.5">
              <h2 className="text-sm font-bold tracking-wider text-white/50 uppercase flex items-center gap-1.5">
                <Disc3 size={14} />
                <span>Albums</span>
              </h2>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 short-land:grid-cols-4 gap-3">
                {albums.map((alb) => (
                  <div
                    key={alb.id}
                    onClick={() => {
                      hapticSelection();
                      setOpenCollection(alb);
                    }}
                    className="group space-y-1.5 cursor-pointer active:scale-95 transition-transform"
                  >
                    <div className="aspect-square rounded-xl overflow-hidden bg-black/40 border border-white/10">
                      <CachedImage src={alb.artworkUrl} alt={alb.title} className="w-full h-full object-cover group-hover:scale-105 transition-transform" />
                    </div>
                    <p className="text-xs font-semibold text-white truncate">{alb.title}</p>
                    <p className="text-[11px] text-white/45 truncate">{alb.subtitle}</p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* PLAYLISTS */}
          {(activeTab === 'all' || activeTab === 'playlists') && playlists.length > 0 && (
            <div className="space-y-2.5">
              <h2 className="text-sm font-bold tracking-wider text-white/50 uppercase flex items-center gap-1.5">
                <ListMusic size={14} />
                <span>Playlists</span>
              </h2>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 short-land:grid-cols-4 gap-3">
                {playlists.map((pl) => (
                  <div
                    key={pl.id}
                    onClick={() => {
                      hapticSelection();
                      setOpenCollection(pl);
                    }}
                    className="group space-y-1.5 cursor-pointer active:scale-95 transition-transform"
                  >
                    <div className="aspect-square rounded-xl overflow-hidden bg-black/40 border border-white/10">
                      <CachedImage src={pl.artworkUrl} alt={pl.title} className="w-full h-full object-cover group-hover:scale-105 transition-transform" />
                    </div>
                    <p className="text-xs font-semibold text-white truncate">{pl.title}</p>
                    <p className="text-[11px] text-white/45 truncate">{pl.subtitle}</p>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* NO RESULTS STATE */}
      {query && !isSearching && !hasAnyResults && (
        <div className="text-center py-16 space-y-2">
          <p className="text-lg font-semibold text-white">No Results Found</p>
          <p className="text-xs text-white/40 max-w-sm mx-auto">
            Try switching to the YouTube Audio tab or adjusting your search keywords.
          </p>
        </div>
      )}

      {/* Collection Detail Drawer (Album / Playlist / Artist) */}
      <CollectionDetailModal
        collection={openCollection}
        quality={quality}
        currentTrackId={currentTrackId}
        onPlayTracks={(tracks, title, art) => {
          setOpenCollection(null);
          onPlayAlbum?.(tracks, title, art);
        }}
        onClose={() => setOpenCollection(null)}
      />

      {/* Context Menu */}
      {menu && (
        <div className="fixed inset-0 z-[300] bg-black/75 backdrop-blur-md veena-fade-in" onClick={() => setMenu(null)}>
          <div
            className="absolute veena-liquid-sheet veena-sheet-in rounded-2xl p-2 space-y-0.5 w-56 shadow-2xl"
            style={{
              left: Math.max(8, Math.min(menuPos.x, typeof window !== 'undefined' ? window.innerWidth - 232 : menuPos.x)),
              top: typeof window !== 'undefined' && menuPos.y + 180 > window.innerHeight ? menuPos.y - 180 : menuPos.y,
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <button className="w-full text-left px-3 py-2 rounded-lg hover:bg-white/10 text-white text-sm" onClick={() => { onPlayNext?.(menu); setMenu(null); }}>Play Next</button>
            <button className="w-full text-left px-3 py-2 rounded-lg hover:bg-white/10 text-white text-sm" onClick={() => { onAddToQueue?.(menu); setMenu(null); }}>Add to Queue (Last)</button>
            <button className="w-full text-left px-3 py-2 rounded-lg hover:bg-white/10 text-white text-sm" onClick={() => { onAddToLiked?.(menu); setMenu(null); }}>Add to Liked Songs</button>
            <button className="w-full text-left px-3 py-2 rounded-lg hover:bg-white/10 text-white/50 text-sm" onClick={() => setMenu(null)}>Cancel</button>
          </div>
        </div>
      )}
    </div>
  );
}
