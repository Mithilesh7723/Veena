import React, { useState, useEffect } from 'react';
import { X, Play, Shuffle, FolderPlus, Check, Loader2, Music, Disc3 } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { AudioQuality, Track, Playlist } from '@/types/music';
import {
  buildTrack,
  saavnGetAlbumDetails,
  saavnGetPlaylistDetails,
  saavnGetArtistDetails,
  expandSparseCollectionDetails,
  type SaavnCollectionItem,
  type SaavnCollectionDetails,
  type SearchResult,
} from '@/services/musicApi';
import { savePlaylist } from '@/services/offlineStorage';
import { hapticMedium, hapticSelection, hapticSuccess, hapticLight } from '@/services/haptics';
import { registerBackHandler } from '@/services/backHandler';
import { CachedImage } from '@/components/ui/CachedImage';
import MarqueeText from '@/components/ui/MarqueeText';

interface CollectionDetailModalProps {
  collection: SaavnCollectionItem | null;
  quality: AudioQuality;
  currentTrackId?: string;
  onPlayTracks: (tracks: Track[], title: string, artworkUrl?: string) => void;
  onClose: () => void;
}

export default function CollectionDetailModal({
  collection,
  quality,
  currentTrackId,
  onPlayTracks,
  onClose,
}: CollectionDetailModalProps) {
  const [activeCollection, setActiveCollection] = useState<SaavnCollectionItem | null>(collection);
  const [details, setDetails] = useState<SaavnCollectionDetails | null>(null);
  const [loading, setLoading] = useState(false);
  const [savedToLib, setSavedToLib] = useState(false);

  useEffect(() => {
    setActiveCollection(collection);
    setSavedToLib(false);
  }, [collection]);

  useEffect(() => {
    if (!activeCollection) return;
    return registerBackHandler(() => {
      onClose();
      return true;
    }, 220);
  }, [activeCollection, onClose]);

  useEffect(() => {
    if (!activeCollection) return;
    let cancelled = false;
    setLoading(true);
    setDetails(null);

    const load = async () => {
      let res: SaavnCollectionDetails | null = null;
      if (activeCollection.type === 'album') {
        res = await saavnGetAlbumDetails(activeCollection.id, quality);
        res = await expandSparseCollectionDetails(res, activeCollection, quality);
      } else if (activeCollection.type === 'artist') {
        res = await saavnGetArtistDetails(activeCollection.id, quality);
      } else {
        res = await saavnGetPlaylistDetails(activeCollection.id, quality);
        res = await expandSparseCollectionDetails(res, activeCollection, quality);
      }
      if (!cancelled) {
        setDetails(res);
        setLoading(false);
      }
    };
    load();
    return () => {
      cancelled = true;
    };
  }, [activeCollection, quality]);

  if (!activeCollection) return null;

  const tracks = details?.tracks || [];
  const title = details?.title || activeCollection.title;
  const subtitle = details?.subtitle || activeCollection.subtitle;
  const firstTrackArt = tracks.find((t) => t.artworkUrl)?.artworkUrl || '';
  const artwork = details?.artworkUrl || firstTrackArt || activeCollection.artworkUrl;

  const handlePlayAll = async (shuffle = false, startIndex = 0) => {
    if (tracks.length === 0) return;
    hapticMedium();
    let ordered: SearchResult[] = [...tracks];
    if (shuffle) {
      for (let idx = ordered.length - 1; idx > 0; idx--) {
        const j = Math.floor(Math.random() * (idx + 1));
        [ordered[idx], ordered[j]] = [ordered[j], ordered[idx]];
      }
    } else if (startIndex > 0) {
      ordered = [...ordered.slice(startIndex), ...ordered.slice(0, startIndex)];
    }
    const built = await Promise.all(ordered.map((r) => buildTrack(r, quality)));
    onPlayTracks(built, title, artwork);
  };

  const handleSaveCollection = async () => {
    if (tracks.length === 0 || savedToLib) return;
    hapticSuccess();
    const built = await Promise.all(tracks.map((r) => buildTrack(r, quality)));
    const newPl: Playlist = {
      id: `pl_saved_${activeCollection.id}`,
      title,
      description: subtitle || 'Saved Collection',
      artworkUrl: artwork,
      tracks: built,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    await savePlaylist(newPl, { allowAutoSuffix: true });
    setSavedToLib(true);
  };

  return (
    <div
      className="fixed inset-0 z-[220] flex items-end landscape:items-center md:items-center justify-center p-0 landscape:p-3 short-land:p-2 md:p-4 bg-black/75 veena-fade-in select-none"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={cn(
          'relative z-10 w-full max-w-lg landscape:max-w-4xl md:max-w-3xl veena-liquid-sheet veena-sheet-in',
          'rounded-t-3xl landscape:rounded-3xl md:rounded-3xl',
          'flex flex-col max-h-[90vh] short-land:max-h-[95vh] overflow-hidden'
        )}
      >
        <div className="absolute top-0 left-8 right-8 h-px bg-gradient-to-r from-transparent via-white/30 to-transparent pointer-events-none" />
        {/* Top bar */}
        <div className="flex items-center justify-between px-5 py-3.5 short-land:py-2 border-b border-white/[0.08] flex-shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <Disc3 size={15} className="text-[#FA2D48] shrink-0" />
            <span className="text-xs font-bold tracking-wider uppercase text-white/60 truncate">
              {activeCollection.type === 'artist'
                ? 'Artist Mix & Top Songs'
                : activeCollection.type === 'album'
                ? 'Album Details'
                : 'Curated Playlist'}
            </span>
          </div>
          <button
            onClick={() => {
              hapticLight();
              onClose();
            }}
            className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/15 flex items-center justify-center text-white/70 hover:text-white active:scale-95 transition-all"
            aria-label="Close"
          >
            <X size={15} />
          </button>
        </div>

        {/* Body: 2-Column in Landscape/Desktop */}
        <div className="flex-1 min-h-0 flex flex-col landscape:flex-row md:flex-row overflow-hidden">
          {/* Left Pane: Hero & Actions */}
          <div className="p-4 sm:p-5 short-land:p-3 landscape:w-[38%] md:w-[38%] flex landscape:flex-col md:flex-col items-center landscape:items-start md:items-start gap-4 short-land:gap-3 border-b landscape:border-b-0 md:border-b-0 landscape:border-r md:border-r border-white/[0.08] flex-shrink-0">
            <div className={cn(
              'w-24 h-24 sm:w-32 sm:h-32 landscape:w-40 landscape:h-40 short-land:w-24 short-land:h-24 overflow-hidden bg-white/5 border border-white/15 shadow-2xl flex-shrink-0',
              activeCollection.type === 'artist' ? 'rounded-full' : 'rounded-2xl'
            )}>
              <CachedImage src={artwork} alt={title} className="w-full h-full object-cover" />
            </div>

            <div className="flex-1 min-w-0 space-y-1.5 w-full">
              <MarqueeText
                as="h2"
                text={title}
                active={!!currentTrackId && tracks.some((t) => t.id === currentTrackId)}
                className="text-base sm:text-lg font-extrabold text-white tracking-tight"
              />
              <MarqueeText
                as="p"
                text={subtitle}
                active={!!currentTrackId && tracks.some((t) => t.id === currentTrackId)}
                className="text-xs text-white/50"
              />
              {tracks.length > 0 && (
                <p className="text-[11px] font-mono text-white/35">
                  {tracks.length} tracks
                </p>
              )}

              <div className="flex flex-wrap items-center gap-2 pt-2 short-land:pt-1">
                <button
                  disabled={loading || tracks.length === 0}
                  onClick={() => handlePlayAll(false)}
                  className="flex items-center gap-1.5 px-4 py-2 short-land:py-1.5 rounded-full bg-[#FA2D48] hover:bg-[#ff3b53] disabled:opacity-40 text-white text-xs font-bold shadow-[0_4px_16px_rgba(250,45,72,0.4)] active:scale-95 transition-all whitespace-nowrap shrink-0"
                >
                  <Play size={13} fill="currentColor" className="shrink-0" />
                  <span>{activeCollection.type === 'artist' ? 'Play Mix' : 'Play All'}</span>
                </button>
                <button
                  disabled={loading || tracks.length === 0}
                  onClick={() => handlePlayAll(true)}
                  className="flex items-center gap-1.5 px-3.5 py-2 short-land:py-1.5 rounded-full bg-white/10 hover:bg-white/15 disabled:opacity-40 border border-white/15 text-white text-xs font-semibold active:scale-95 transition-all whitespace-nowrap shrink-0"
                >
                  <Shuffle size={13} className="shrink-0" />
                  <span>Shuffle</span>
                </button>
                <button
                  disabled={loading || tracks.length === 0 || savedToLib}
                  onClick={handleSaveCollection}
                  className={cn(
                    'p-2 short-land:p-1.5 rounded-full border transition-all active:scale-95',
                    savedToLib
                      ? 'bg-emerald-500/20 border-emerald-500/40 text-emerald-400'
                      : 'bg-white/10 hover:bg-white/15 border-white/15 text-white/75 hover:text-white'
                  )}
                  title={savedToLib ? 'Saved to Library' : 'Save to Library'}
                >
                  {savedToLib ? <Check size={14} /> : <FolderPlus size={14} />}
                </button>
              </div>
            </div>
          </div>

          {/* Right Pane: Tracks & Artist Albums */}
          <div className="flex-1 min-h-0 overflow-y-auto p-3 sm:p-4 space-y-1.5">
            {loading ? (
              <div className="flex flex-col items-center justify-center h-44 gap-2 text-white/50">
                <Loader2 size={24} className="animate-spin text-[#FA2D48]" />
                <span className="text-xs">Loading tracks…</span>
              </div>
            ) : tracks.length === 0 ? (
              <div className="flex flex-col items-center justify-center h-44 gap-2 text-white/40 text-center">
                <Music size={26} />
                <p className="text-xs">No playable tracks returned for this selection.</p>
              </div>
            ) : (
              <>
                {tracks.map((tr, idx) => {
                  const isCurrent = currentTrackId === tr.id;
                  return (
                  <div
                    key={`${tr.id}_${idx}`}
                    onClick={() => handlePlayAll(false, idx)}
                    className={cn(
                      'veena-list-row flex items-center justify-between gap-3 p-2 rounded-xl border cursor-pointer transition-colors active:scale-[0.99] group',
                      isCurrent
                        ? 'bg-[#FA2D48]/10 border-[#FA2D48]/35'
                        : 'bg-white/[0.04] hover:bg-white/[0.09] border-white/[0.06]'
                    )}
                  >
                    <div className="flex items-center gap-3 min-w-0 flex-1">
                      <span className="text-xs font-mono text-white/35 w-5 text-center shrink-0">
                        {idx + 1}
                      </span>
                      <CachedImage
                        src={tr.artworkUrl}
                        alt={tr.title}
                        className="w-10 h-10 rounded-lg object-cover shrink-0 bg-black/40"
                      />
                      <div className="min-w-0 flex-1">
                        {isCurrent ? (
                          <MarqueeText
                            as="p"
                            text={tr.title}
                            active
                            className="text-xs font-semibold text-[#FA2D48]"
                          />
                        ) : (
                          <p className="truncate text-xs font-semibold text-white group-hover:text-[#FA2D48] transition-colors">
                            {tr.title}
                          </p>
                        )}
                        {isCurrent ? (
                          <MarqueeText
                            as="p"
                            text={tr.artist}
                            active
                            className="text-[11px] text-white/45"
                          />
                        ) : (
                          <p className="truncate text-[11px] text-white/45">
                            {tr.artist}
                          </p>
                        )}
                      </div>
                    </div>
                    <span className="w-11 text-right text-[11px] font-mono tabular-nums text-white/40 shrink-0 pr-1">
                      {Math.floor(tr.duration / 60)}:{(tr.duration % 60).toString().padStart(2, '0')}
                    </span>
                  </div>
                  );
                })}

                {details?.topAlbums && details.topAlbums.length > 0 && (
                  <div className="pt-4 space-y-2">
                    <p className="text-[10px] font-bold tracking-wider uppercase text-white/40 px-1">
                      Top Releases
                    </p>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                      {details.topAlbums.slice(0, 6).map((alb) => (
                        <button
                          key={alb.id}
                          onClick={() => {
                            hapticSelection();
                            setActiveCollection(alb);
                            setSavedToLib(false);
                          }}
                          className="text-left p-2 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/10 transition-all active:scale-95"
                        >
                          <CachedImage
                            src={alb.artworkUrl}
                            alt={alb.title}
                            className="w-full aspect-square rounded-lg object-cover mb-1.5"
                          />
                          <p className="text-xs font-semibold text-white truncate">{alb.title}</p>
                          <p className="text-[10px] text-white/40 truncate">{alb.subtitle}</p>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
