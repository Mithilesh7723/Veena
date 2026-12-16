import React, { lazy, Suspense, useState, useEffect, useMemo, useRef } from 'react';
import { X, Play, Shuffle, FolderPlus, Check, Loader2, Music, Disc3, ChevronLeft, ListStart, UserRound } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { AudioQuality, Track, Playlist } from '@/types/music';
import {
  buildTrack,
  saavnGetAlbumDetails,
  saavnGetPlaylistDetails,
  saavnGetArtistDetails,
  expandSparseCollectionDetails,
  loadCatalogArtistDetails,
  saavnSearchArtists,
  searchAll,
  resolveFullTrackStream,
  type SaavnCollectionItem,
  type SaavnCollectionDetails,
  type SearchResult,
} from '@/services/musicApi';
import { getAllOfflineTracks, isTrackDownloaded, savePlaylist, subscribeToDownloads, toggleDownloadTrack, type DownloadProgress } from '@/services/offlineStorage';
import { isSaavnPlaceholderImage } from '@/services/saavnApi';
import { hapticMedium, hapticSelection, hapticSuccess, hapticLight } from '@/services/haptics';
import { registerBackHandler } from '@/services/backHandler';
import { CachedImage } from '@/components/ui/CachedImage';
import MarqueeText from '@/components/ui/MarqueeText';
import DownloadIndicator from '@/components/ui/DownloadIndicator';

const AddToPlaylistModal = lazy(() => import('@/components/AddToPlaylistModal'));

interface CollectionDetailModalProps {
  collection: SaavnCollectionItem | null;
  prefetchedArtistDetails?: SaavnCollectionDetails | null;
  artistSource?: Track;
  onPlayTrack?: (track: SearchResult) => void;
  onPlayNext?: (track: SearchResult) => void;
  playNextTrackIds?: ReadonlySet<string>;
  quality: AudioQuality;
  currentTrackId?: string;
  onPlayTracks: (tracks: Track[], title: string, artworkUrl?: string, selectedTrack?: boolean) => void;
  onClose: () => void;
}

const artistKey = (name: string) =>
  name.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();

const compactListenerCount = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });

function getArtistChoices(track?: Track | SearchResult): SaavnCollectionItem[] {
  if (!track) return [];
  const credits = track.artists?.length ? track.artists : (track.artist.trim() || 'Unknown Artist').split(',').map(
    (name, index) => ({ name, id: index === 0 ? track.artistId : undefined, image: undefined }),
  );
  const choices = new Map<string, SaavnCollectionItem>();
  for (const credit of credits) {
    const name = credit.name.trim();
    const key = artistKey(name);
    if (!key || choices.has(key)) continue;
    choices.set(key, {
      id: credit.id || '',
      title: name,
      type: 'artist',
      subtitle: '',
      artworkUrl: credit.image && !isSaavnPlaceholderImage(credit.image) ? credit.image : '',
    });
  }
  return [...choices.values()];
}

async function loadArtistProfile(
  artist: SaavnCollectionItem,
  source: Track,
  quality: AudioQuality,
  signal: AbortSignal,
): Promise<SaavnCollectionDetails | null> {
  let id = artist.id;
  const name = artistKey(artist.title);
  if (!id && name !== 'unknown artist') {
    const matches = (await saavnSearchArtists(artist.title, 10, signal))
      .filter((candidate) => candidate.id && artistKey(candidate.title) === name);
    if (matches.length === 1) id = matches[0].id;
  }
  if (signal.aborted) return null;
  if (id) {
    const details = await saavnGetArtistDetails(id, quality);
    if (details?.tracks.length || details?.topAlbums?.length) return details;
  }
  if (signal.aborted) return null;
  const candidates = name === 'unknown artist' ? [] : await searchAll(artist.title, quality, signal);
  const matches = candidates.filter((track) =>
    getArtistChoices(track).some((credit) => artistKey(credit.title) === name),
  );
  return {
    id: id || name,
    type: 'artist',
    title: artist.title,
    subtitle: '',
    artworkUrl: artist.artworkUrl,
    tracks: matches.length ? matches : [source],
  };
}

export default function CollectionDetailModal({
  collection,
  prefetchedArtistDetails,
  artistSource,
  onPlayTrack,
  onPlayNext,
  playNextTrackIds,
  quality,
  currentTrackId,
  onPlayTracks,
  onClose,
}: CollectionDetailModalProps) {
  const choices = useMemo(() => getArtistChoices(artistSource), [artistSource]);
  const initialCollection = collection ?? (choices.length === 1 ? choices[0] : null);
  const [activeCollection, setActiveCollection] = useState(initialCollection);
  const [artistProfile, setArtistProfile] = useState<SaavnCollectionItem | null>(null);
  const [details, setDetails] = useState<SaavnCollectionDetails | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [savedToLib, setSavedToLib] = useState(false);
  const [playlistSelection, setPlaylistSelection] = useState<{ title: string; tracks: Track[]; artworkUrl: string } | null>(null);
  const [artistPortraits, setArtistPortraits] = useState<Record<string, string>>({});
  const [downloadedIds, setDownloadedIds] = useState<ReadonlySet<string>>(new Set());
  const pendingDownloads = useRef(new Set<string>());
  const [busyDownloads, setBusyDownloads] = useState<ReadonlySet<string>>(new Set());
  const [streamingDownloads, setStreamingDownloads] = useState<ReadonlyMap<string, DownloadProgress>>(new Map());
  const [downloadError, setDownloadError] = useState('');

  useEffect(() => {
    if (choices.length < 2) return;
    const controller = new AbortController();
    for (const choice of choices) {
      if (choice.artworkUrl) continue;
      const key = artistKey(choice.title);
      void (async () => {
        const matches = await saavnSearchArtists(choice.title, 10, controller.signal);
        const exact = matches.filter((artist) => artistKey(artist.title) === key);
        const match = choice.id
          ? matches.find((artist) => artist.id === choice.id.replace(/^art_/, ''))
          : exact.length === 1 ? exact[0] : undefined;
        if (controller.signal.aborted) return;
        const id = choice.id || match?.id;
        let portrait = match?.artworkUrl;
        if ((!portrait || isSaavnPlaceholderImage(portrait)) && id) {
          portrait = (await saavnGetArtistDetails(id, quality))?.artistImageUrl;
        }
        const resolvedPortrait = portrait;
        if (!controller.signal.aborted && resolvedPortrait && !isSaavnPlaceholderImage(resolvedPortrait)) {
          setArtistPortraits((previous) => ({ ...previous, [key]: resolvedPortrait }));
        }
      })();
    }
    return () => controller.abort();
  }, [choices, quality]);

  useEffect(() => {
    if (!artistSource) return;
    let cancelled = false;
    let lastActiveIds = new Set<string>();
    void getAllOfflineTracks().then((tracks) => {
      if (!cancelled) setDownloadedIds(new Set(tracks.map((track) => track.id)));
    }).catch(() => {});
    const unsubscribe = subscribeToDownloads((downloads) => {
      setStreamingDownloads(downloads);
      for (const id of lastActiveIds) {
        if (downloads.has(id) || pendingDownloads.current.has(id)) continue;
        void isTrackDownloaded(id).then((downloaded) => {
          if (cancelled || !downloaded || pendingDownloads.current.has(id)) return;
          setDownloadedIds((previous) => new Set(previous).add(id));
        }).catch(() => {});
      }
      lastActiveIds = new Set(downloads.keys());
    });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [artistSource]);

  useEffect(() => {
    setActiveCollection(initialCollection);
    setArtistProfile(null);
    setSavedToLib(false);
  }, [initialCollection]);

  const goBack = () => {
    if (playlistSelection) {
      setPlaylistSelection(null);
    } else if (artistProfile) {
      selectCollection(artistProfile);
      setArtistProfile(null);
    } else if (artistSource && activeCollection && choices.length > 1) {
      selectCollection(null);
    } else {
      onClose();
    }
  };

  const selectCollection = (next: SaavnCollectionItem | null) => {
    setDetails(null);
    setLoading(!!next);
    setSavedToLib(false);
    setActiveCollection(next);
  };

  const isOpen = !!activeCollection || !!artistSource;
  useEffect(() => {
    if (!isOpen) return;
    return registerBackHandler(() => {
      goBack();
      return true;
    }, 220);
  }, [isOpen, activeCollection, artistProfile, choices.length, artistSource, onClose, playlistSelection]);

  useEffect(() => {
    if (!activeCollection) return;
    if (prefetchedArtistDetails?.id === activeCollection.id && activeCollection.type === 'artist') {
      setDetails(prefetchedArtistDetails);
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    setLoading(true);
    setDetails(null);

    const load = async () => {
      let res: SaavnCollectionDetails | null = null;
      if (activeCollection.type === 'album') {
        res = await saavnGetAlbumDetails(activeCollection.id, quality);
        res = await expandSparseCollectionDetails(res, activeCollection, quality);
      } else if (activeCollection.type === 'artist') {
        res = artistSource
          ? await loadArtistProfile(activeCollection, artistSource, quality, controller.signal)
          : await loadCatalogArtistDetails(activeCollection, quality, controller.signal);
      } else {
        res = await saavnGetPlaylistDetails(activeCollection.id, quality);
        res = await expandSparseCollectionDetails(res, activeCollection, quality);
      }
      if (!controller.signal.aborted) {
        setDetails(res);
        setLoading(false);
      }
    };
    void load().catch(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [activeCollection, artistSource, quality, loadAttempt, prefetchedArtistDetails]);

  if (!activeCollection) {
    if (!artistSource) return null;
    return (
      <div
        className="fixed inset-0 z-[220] flex items-end sm:items-center justify-center bg-black/75"
        role="dialog"
        aria-modal="true"
        aria-label="Choose artist"
        onClick={onClose}
      >
        <div className="veena-liquid-sheet w-full max-w-sm rounded-t-3xl sm:rounded-3xl p-4 max-h-[80dvh] overflow-y-auto" onClick={(event) => event.stopPropagation()}>
          <div className="flex items-center justify-between gap-3 pb-3">
            <h2 className="text-base font-semibold">Choose artist</h2>
            <button type="button" className="p-2 rounded-full bg-white/10" onClick={onClose} aria-label="Close">
              <X size={16} />
            </button>
          </div>
          {choices.map((artist) => {
            const key = artistKey(artist.title);
            const portrait = artist.artworkUrl || artistPortraits[key];
            return (
            <button
              key={key}
              type="button"
              className="flex w-full items-center gap-3 rounded-xl px-2 py-2.5 text-left hover:bg-white/10"
              onClick={() => { hapticSelection(); selectCollection({ ...artist, artworkUrl: portrait || '' }); }}
            >
              {portrait ? (
                <CachedImage src={portrait} alt="" className="w-9 h-9 shrink-0 rounded-full object-cover" />
              ) : (
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-white/10 text-white/50">
                  <UserRound size={18} aria-hidden="true" />
                </span>
              )}
              <span className="text-sm font-medium break-words min-w-0">{artist.title}</span>
            </button>
            );
          })}
        </div>
      </div>
    );
  }

  const tracks = details?.tracks || [];
  const title = details?.title || activeCollection.title;
  const rawSubtitle = details?.subtitle || activeCollection.subtitle;
  const subtitle = activeCollection.type === 'artist'
    ? rawSubtitle.replace(/\b(\d{1,3}(?:,\d{3})+|\d+)(?=\s+listeners?\b)/gi, (count) =>
        compactListenerCount.format(Number(count.replace(/,/g, ''))).toLowerCase(),
      )
    : rawSubtitle;
  const firstTrackArt = tracks.find((t) => t.artworkUrl)?.artworkUrl || '';
  const artwork = activeCollection.type === 'artist'
    ? details?.artistImageUrl || activeCollection.artworkUrl
    : details?.artworkUrl || firstTrackArt || activeCollection.artworkUrl;

  const handlePlayAll = async (shuffle = false, startIndex?: number) => {
    if (tracks.length === 0) return;
    hapticMedium();
    let ordered: SearchResult[] = [...tracks];
    if (shuffle) {
      for (let idx = ordered.length - 1; idx > 0; idx--) {
        const j = Math.floor(Math.random() * (idx + 1));
        [ordered[idx], ordered[j]] = [ordered[j], ordered[idx]];
      }
    } else if (startIndex !== undefined && startIndex > 0) {
      ordered = [...ordered.slice(startIndex), ...ordered.slice(0, startIndex)];
    }
    const built = await Promise.all(ordered.map((r) => artistSource?.id === r.id ? artistSource : buildTrack(r, quality)));
    onPlayTracks(built, title, artwork, startIndex !== undefined);
  };

  const handleSaveCollection = async () => {
    if (tracks.length === 0 || (!artistSource && savedToLib)) return;
    hapticSelection();
    const built = await Promise.all(tracks.map((r) => artistSource?.id === r.id ? artistSource : buildTrack(r, quality)));
    if (artistSource) {
      setPlaylistSelection({ title, tracks: built, artworkUrl: artwork });
      return;
    }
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
    hapticSuccess();
  };

  const handleOffline = async (result: SearchResult) => {
    if (pendingDownloads.current.has(result.id)) return;
    pendingDownloads.current.add(result.id);
    setBusyDownloads(new Set(pendingDownloads.current));
    setDownloadError('');
    hapticSelection();
    try {
      const track = await buildTrack(result, quality);
      if (!track.streamUrl && !await isTrackDownloaded(track.id)) {
        track.streamUrl = await resolveFullTrackStream(track, quality);
      }
      const downloaded = await toggleDownloadTrack(track);
      setDownloadedIds((previous) => {
        const next = new Set(previous);
        if (downloaded) next.add(track.id);
        else next.delete(track.id);
        return next;
      });
    } catch {
      setDownloadError(`Could not update the offline copy of ${result.title}. Try again.`);
    } finally {
      pendingDownloads.current.delete(result.id);
      setBusyDownloads(new Set(pendingDownloads.current));
    }
  };

  const canGoBack = !!artistProfile || (!!artistSource && choices.length > 1);
  const artistHeading = artistSource ? 'Artist' : 'Artist Mix & Top Songs';
  const playRow = (track: SearchResult, index: number) => {
    if (onPlayTrack) {
      hapticSelection();
      onPlayTrack(track);
    } else {
      void handlePlayAll(false, index);
    }
  };

  return (
    <>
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
            {canGoBack ? (
              <button type="button" onClick={goBack} aria-label="Back" className="shrink-0 p-1.5 rounded-full hover:bg-white/10">
                <ChevronLeft size={16} />
              </button>
            ) : <Disc3 size={15} className="text-[#FA2D48] shrink-0" />}
            <span className="text-xs font-bold tracking-wider uppercase text-white/60 truncate">
              {activeCollection.type === 'artist'
                ? artistHeading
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
              activeCollection.type === 'artist' ? 'rounded-full' : 'rounded-2xl',
              artistSource && '[@media(max-width:379px)]:w-14 [@media(max-width:379px)]:h-14'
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

              <div className="-mb-1 -mr-1.5 flex flex-wrap items-center pt-2 short-land:pt-1 [&>button]:mb-1 [&>button]:mr-1.5 [&>button]:h-8 short-land:[&>button]:h-7">
                <button
                  disabled={loading || tracks.length === 0}
                  onClick={() => handlePlayAll(false)}
                  className="flex items-center gap-1.5 px-4 rounded-full bg-[#FA2D48] hover:bg-[#ff3b53] disabled:opacity-40 text-white text-xs font-bold shadow-[0_4px_16px_rgba(250,45,72,0.4)] active:scale-95 transition-all whitespace-nowrap shrink-0"
                >
                  <Play size={13} fill="currentColor" className="shrink-0" />
                  <span>{activeCollection.type === 'artist' && !artistSource ? 'Play Mix' : 'Play All'}</span>
                </button>
                <button
                  disabled={loading || tracks.length === 0}
                  onClick={() => handlePlayAll(true)}
                  className="flex items-center gap-1.5 px-3.5 rounded-full bg-white/10 hover:bg-white/15 disabled:opacity-40 border border-white/15 text-white text-xs font-semibold active:scale-95 transition-all whitespace-nowrap shrink-0"
                >
                  <Shuffle size={13} className="shrink-0" />
                  <span>Shuffle</span>
                </button>
                <button
                  disabled={loading || tracks.length === 0 || (!artistSource && savedToLib)}
                  onClick={handleSaveCollection}
                  className={cn(
                    'grid w-8 short-land:w-7 shrink-0 place-items-center rounded-full border transition-all active:scale-95',
                    savedToLib
                      ? artistSource
                        ? 'bg-[#FA2D48]/15 border-[#FA2D48]/40 text-[#FA2D48]'
                        : 'bg-emerald-500/20 border-emerald-500/40 text-emerald-400'
                      : 'bg-white/10 hover:bg-white/15 border-white/15 text-white/75 hover:text-white'
                  )}
                  aria-label={artistSource ? 'Add to Playlist' : undefined}
                  title={artistSource ? 'Add to Playlist' : savedToLib ? 'Saved to Library' : 'Save to Library'}
                >
                  {savedToLib && !artistSource ? <Check size={14} /> : <FolderPlus size={14} />}
                </button>
              </div>
            </div>
          </div>

          {/* Right Pane: Tracks & Artist Albums */}
          <div className="flex-1 min-h-0 overflow-y-auto p-3 sm:p-4 space-y-1.5">
            {downloadError && <p role="alert" className="text-xs text-[#FA2D48]">{downloadError}</p>}
            {loading ? (
              <div className="flex flex-col items-center justify-center h-44 gap-2 text-white/50">
                <Loader2 size={24} className="animate-spin text-[#FA2D48]" />
                <span className="text-xs">Loading tracks…</span>
              </div>
            ) : tracks.length === 0 ? (
              <div className="flex flex-col items-center justify-center h-44 gap-2 text-white/40 text-center">
                <Music size={26} />
                <p className="text-xs">No playable tracks are available for this selection.</p>
                <button type="button" onClick={() => setLoadAttempt(attempt => attempt + 1)}
                  className="rounded-full border border-white/15 px-3 py-1.5 text-xs font-semibold text-white/75">
                  Retry
                </button>
              </div>
            ) : (
              <>
                {tracks.map((tr, idx) => {
                  const isCurrent = currentTrackId === tr.id;
                  const isPlayingNext = playNextTrackIds?.has(tr.id) ?? false;
                  const isDownloaded = downloadedIds.has(tr.id);
                  const progress = streamingDownloads.get(tr.id);
                  const downloadBusy = busyDownloads.has(tr.id) || !!progress;
                  return (
                  <div
                    key={`${tr.id}_${idx}`}
                    onClick={!onPlayTrack ? () => playRow(tr, idx) : undefined}
                    className={cn(
                      'veena-list-row flex items-center justify-between gap-3 p-2 rounded-xl border transition-colors',
                      !onPlayTrack && 'cursor-pointer active:scale-[0.99] group',
                      isCurrent
                        ? 'bg-[#FA2D48]/10 border-[#FA2D48]/35'
                        : 'bg-white/[0.04] border-white/[0.06]',
                      !onPlayTrack && !isCurrent && 'hover:bg-white/[0.09]'
                    )}
                  >
                    <div className="relative flex items-center gap-3 min-w-0 flex-1">
                      {onPlayTrack && (
                        <button type="button" className="absolute inset-0 w-full h-full rounded-md hover:bg-white/5 active:bg-white/10" onClick={() => playRow(tr, idx)} aria-label={`Play ${tr.title}`} />
                      )}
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
                    <span className={cn('w-11 text-right text-[11px] font-mono tabular-nums text-white/40 shrink-0 pr-1', artistSource && '[@media(max-width:379px)]:hidden')}>
                      {Math.floor(tr.duration / 60)}:{(tr.duration % 60).toString().padStart(2, '0')}
                    </span>
                    {onPlayNext && (
                      <button
                        type="button"
                        onClick={() => onPlayNext(tr)}
                        aria-label={`Play next: ${tr.title}`}
                        aria-pressed={isPlayingNext}
                        title={isPlayingNext ? 'Undo Play Next' : 'Play Next'}
                        className={cn('shrink-0 p-2 rounded-full hover:bg-white/10 active:scale-90', isPlayingNext ? 'bg-[#FA2D48]/15 text-[#FA2D48]' : 'text-white/60 hover:text-white')}
                      >
                        <ListStart size={16} />
                      </button>
                    )}
                    {artistSource && (
                      <button
                        type="button"
                        disabled={downloadBusy}
                        onClick={(event) => {
                          if (event.detail > 0) event.currentTarget.blur();
                          void handleOffline(tr);
                        }}
                        aria-label={`Download offline: ${tr.title}`}
                        aria-pressed={isDownloaded}
                        aria-busy={downloadBusy}
                        title={downloadBusy
                          ? progress?.percent ? `Downloading: ${progress.percent}%` : isDownloaded ? 'Removing offline download…' : 'Downloading…'
                          : isDownloaded ? 'Saved Offline · Remove Download' : 'Download Offline'}
                        className={cn(
                          'shrink-0 rounded-full p-2 transition-colors enabled:active:scale-90 focus:outline-none focus-visible:outline focus-visible:outline-1 focus-visible:outline-white/70',
                          downloadBusy ? 'text-[#FA2D48]' : isDownloaded ? 'text-emerald-300/75' : 'text-white/60',
                        )}
                      >
                        <DownloadIndicator busy={downloadBusy} downloaded={isDownloaded} percent={progress?.percent} />
                      </button>
                    )}
                  </div>
                  );
                })}
              </>
            )}
            {!loading && details?.topAlbums && details.topAlbums.length > 0 && (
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
                            if (artistSource) setArtistProfile(activeCollection);
                            selectCollection(alb);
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
          </div>
        </div>
      </div>
    </div>
    {playlistSelection && (
      <Suspense fallback={null}>
        <AddToPlaylistModal
          collection={playlistSelection}
          onClose={() => setPlaylistSelection(null)}
          onAdded={() => setSavedToLib(true)}
        />
      </Suspense>
    )}
    </>
  );
}
