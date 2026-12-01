import React, { useState, useEffect, useRef } from 'react';
import { Search, X, Loader2, Music, Play, ListPlus, Check } from 'lucide-react';
import { cn } from '@/lib/utils';
import { searchAll, type SearchResult, APPLE_CATEGORIES } from '@/services/musicApi';
import type { AudioQuality } from '@/types/music';
import { CachedImage } from './ui/CachedImage';

interface SearchExploreProps {
  quality: AudioQuality;
  onSelectTrack: (result: SearchResult, results?: SearchResult[]) => void;
  onAddToQueue?: (result: SearchResult) => void;
  onPlayNext?: (result: SearchResult) => void;
  onAddToLiked?: (result: SearchResult) => void;
  className?: string;
}

export default function SearchExplore({
  quality,
  onSelectTrack,
  onAddToQueue,
  onPlayNext,
  onAddToLiked,
  className,
}: SearchExploreProps) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SearchResult[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [addedIds, setAddedIds] = useState<Set<string>>(new Set());
  const [menu, setMenu] = useState<SearchResult | null>(null);
  const [menuPos, setMenuPos] = useState<{x:number;y:number}>({x:0,y:0});
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Debounced search
  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    if (!query.trim()) {
      setResults([]);
      setIsSearching(false);
      return;
    }

    setIsSearching(true);
    debounceRef.current = setTimeout(async () => {
      try {
        const res = await searchAll(query, quality);
        setResults(res);
      } catch (err) {
        console.error('[Search] Error:', err);
      } finally {
        setIsSearching(false);
      }
    }, 500);

    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [query, quality]);

  const topResult = results[0];
  const songResults = results.slice(1);

  return (
    <div className={cn('h-full overflow-y-auto px-3 sm:px-6 md:px-8 py-4 sm:py-6 short-land:py-2 pb-[calc(8rem+env(safe-area-inset-bottom,0px))] short-land:pb-[calc(6.5rem+env(safe-area-inset-bottom,0px))] lg:pb-28 space-y-6 sm:space-y-8 short-land:space-y-3 max-w-[1600px] mx-auto', className)}>
      {/* ========================================================= */}
      {/* HEADER & SEARCH BAR */}
      {/* ========================================================= */}
      <div className="space-y-4 short-land:space-y-2">
        <h1 className="text-2xl sm:text-3xl md:text-4xl short-land:text-xl font-extrabold tracking-tight text-white">
          Search
        </h1>

        <div className="relative">
          <div className="flex items-center gap-3 w-full px-4 py-3 sm:py-3.5 short-land:py-2 rounded-2xl bg-black/40 backdrop-blur-3xl border border-white/20 focus-within:border-white/40 focus-within:bg-black/50 transition-all shadow-[0_12px_40px_rgba(0,0,0,0.6),inset_0_1px_1.5px_rgba(255,255,255,0.3)]">
            <Search size={18} className="text-white/50 flex-shrink-0" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Artists, Songs, Lyrics, and More"
              className="w-full bg-transparent text-sm md:text-base text-white placeholder-white/40 outline-none font-medium"
              autoFocus
            />
            {query && (
              <button
                onClick={() => setQuery('')}
                className="p-1 rounded-full bg-white/10 hover:bg-white/20 text-white/70 hover:text-white transition-colors"
                aria-label="Clear search"
              >
                <X size={14} />
              </button>
            )}
            {isSearching && (
              <Loader2 size={16} className="text-[#FA2D48] animate-spin flex-shrink-0" />
            )}
          </div>
        </div>
      </div>

      {/* ========================================================= */}
      {/* EMPTY STATE: BROWSE CATEGORIES */}
      {/* ========================================================= */}
      {!query && (
        <div className="space-y-4 pb-8">
          <h2 className="text-xl md:text-2xl font-bold tracking-tight text-white">
            Browse Categories
          </h2>

          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 xl:grid-cols-8 short-land:grid-cols-4 gap-2.5 sm:gap-3 short-land:gap-2">
            {APPLE_CATEGORIES.map(cat => (
              <div
                key={cat.id}
                onClick={() => setQuery(cat.title)}
                className="group relative h-24 sm:h-28 short-land:h-16 rounded-2xl p-3 sm:p-4 short-land:p-2.5 flex flex-col justify-between cursor-pointer overflow-hidden bg-white/[0.06] backdrop-blur-xl border border-white/15 shadow-[0_8px_24px_rgba(0,0,0,0.4),inset_0_1px_1px_rgba(255,255,255,0.25)] hover:border-white/30 active:scale-95 transition-all"
              >
                {/* Specular top rim light */}
                <div className="absolute top-0 left-0 right-0 h-[1px] bg-gradient-to-r from-transparent via-white/30 to-transparent pointer-events-none z-10" />
                {cat.imageUrl && (
                  <CachedImage
                    src={cat.imageUrl}
                    alt={cat.title}
                    className="absolute inset-0 w-full h-full object-cover brightness-[0.55] group-hover:scale-105 group-hover:brightness-[0.65] transition-all duration-500 pointer-events-none"
                  />
                )}
                <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/30 to-black/20 pointer-events-none" />
                <span className="relative z-10 text-xs sm:text-sm font-extrabold text-white tracking-tight drop-shadow-md">
                  {cat.title}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ========================================================= */}
      {/* ACTIVE SEARCH RESULTS */}
      {/* ========================================================= */}
      {query && results.length > 0 && (
        <div className="space-y-8 pb-12">
          {/* Top Result Card */}
          {topResult && (
            <div className="space-y-3">
              <h2 className="text-sm font-bold tracking-wider text-white/50 uppercase">
                Top Result
              </h2>
              <div
                onClick={() => onSelectTrack(topResult, results)}
                onContextMenu={(e) => { e.preventDefault(); setMenu(topResult); }}
                onTouchStart={(e) => { (window as any).__lp = setTimeout(() => { const t=e.touches[0]; setMenuPos({x:t.clientX,y:t.clientY}); setMenu(topResult); }, 500); }}
                onTouchEnd={() => { clearTimeout((window as any).__lp); }}
                onTouchMove={() => { clearTimeout((window as any).__lp); }}
                className="group relative flex items-center gap-3.5 sm:gap-5 short-land:gap-3 p-3.5 sm:p-5 short-land:p-2.5 rounded-2xl bg-black/40 backdrop-blur-2xl border border-white/15 cursor-pointer hover:border-white/30 transition-all shadow-[0_12px_40px_rgba(0,0,0,0.6),inset_0_1px_1.5px_rgba(255,255,255,0.25)]"
              >
                <div className="relative w-20 h-20 sm:w-28 sm:h-28 md:w-32 md:h-32 short-land:w-16 short-land:h-16 rounded-xl overflow-hidden flex-shrink-0 bg-black/40 shadow-xl">
                  <CachedImage
                    src={topResult.artworkUrl}
                    alt={topResult.title}
                    className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                  />
                  <div className="absolute inset-0 bg-black/30 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                    <div className="w-12 h-12 rounded-full bg-[#FA2D48] text-white flex items-center justify-center shadow-xl">
                      <Play size={22} fill="currentColor" className="ml-0.5" />
                    </div>
                  </div>
                </div>

                <div className="flex-1 min-w-0 space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="text-[10px] font-semibold text-white/50 uppercase tracking-wider">
                      Song
                    </span>
                    {topResult.isExplicit && (
                      <span className="apple-badge-explicit">E</span>
                    )}
                  </div>
                  <h3 className="text-lg md:text-2xl font-bold text-white group-hover:text-[#FA2D48] transition-colors truncate">
                    {topResult.title}
                  </h3>
                  <p className="text-sm font-medium text-white/60 truncate">
                    {topResult.artist}
                  </p>
                  <p className="text-xs text-white/40 truncate">
                    {topResult.album}
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* Songs List */}
          {songResults.length > 0 && (
            <div className="space-y-3">
              <h2 className="text-sm font-bold tracking-wider text-white/50 uppercase">
                Songs
              </h2>
              <div className="space-y-1 bg-black/40 backdrop-blur-2xl rounded-2xl p-2 border border-white/15 divide-y divide-white/[0.06] shadow-[0_12px_40px_rgba(0,0,0,0.6),inset_0_1px_1.5px_rgba(255,255,255,0.2)]">
                {songResults.map((result) => (
                  <div
                    key={result.id}
                    onClick={() => onSelectTrack(result, results)}
                    onContextMenu={(e) => { e.preventDefault(); setMenuPos({x:e.clientX,y:e.clientY}); setMenu(result); }}
                    onTouchStart={() => { (window as any).__lp = setTimeout(() => setMenu(result), 500); }}
                    onTouchEnd={() => { clearTimeout((window as any).__lp); }}
                    onTouchMove={() => { clearTimeout((window as any).__lp); }}
                    className="flex items-center gap-3.5 p-2.5 rounded-xl hover:bg-white/[0.06] cursor-pointer transition-colors group"
                  >
                    <div className="relative w-11 h-11 rounded-lg overflow-hidden flex-shrink-0 bg-black/40">
                      <CachedImage
                        src={result.artworkUrl}
                        alt={result.title}
                        className="w-full h-full object-cover"
                      />
                      <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                        <Play size={16} fill="white" className="text-white ml-0.5" />
                      </div>
                    </div>

                    <div className="flex-1 min-w-0 space-y-0.5">
                      <div className="flex items-center gap-1.5">
                        <p className="text-sm font-semibold text-white group-hover:text-[#FA2D48] transition-colors truncate">
                          {result.title}
                        </p>
                        {result.isExplicit && (
                          <span className="apple-badge-explicit">E</span>
                        )}
                      </div>
                      <p className="text-xs text-white/50 truncate">
                        {result.artist} · {result.album}
                      </p>
                    </div>

                    <button
                      onClick={(e) => { e.stopPropagation(); setAddedIds(prev => { const n = new Set(prev); if (n.has(result.id)) { n.delete(result.id); } else { n.add(result.id); } return n; }); onAddToQueue?.(result); }}
                      className={`p-2 rounded-full bg-white/10 hover:bg-white/20 transition-colors flex-shrink-0 active:scale-90 ${addedIds.has(result.id) ? "text-[#FA2D48]" : "text-white/70 hover:text-white"}`}
                      aria-label="Add to queue"
                    >
                      <ListPlus size={14} />
                    </button>
                    <div className="flex items-center gap-3 text-white/40 font-mono text-xs pr-2 flex-shrink-0">
                      {result.duration > 0 && (
                        <span>
                          {Math.floor(result.duration / 60)}:{(result.duration % 60).toString().padStart(2, '0')}
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* NO RESULTS STATE */}
      {query && !isSearching && results.length === 0 && (
        <div className="text-center py-16 space-y-2">
          <p className="text-lg font-semibold text-white">No Results Found</p>
          <p className="text-xs text-white/40 max-w-sm mx-auto">
            Please check the spelling of your keywords or try searching for another artist, song, or album.
          </p>
        </div>
      )}
      {menu && (
        <div className="fixed inset-0 z-[300] bg-black/30 backdrop-blur-sm" onClick={() => setMenu(null)}>
          <div className="absolute bg-black/40 backdrop-blur-3xl rounded-2xl p-2 space-y-0.5 w-56 shadow-2xl border border-white/20" style={{left: Math.max(8, Math.min(menuPos.x, (typeof window!=='undefined'?window.innerWidth-232:menuPos.x))), top: (typeof window!=='undefined' && menuPos.y + 180 > window.innerHeight) ? menuPos.y - 180 : menuPos.y}} onClick={(e) => e.stopPropagation()}>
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
