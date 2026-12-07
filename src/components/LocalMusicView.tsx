import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  ArrowLeft, Search, Play, Shuffle, RefreshCw, Music2,
  HardDrive, Smartphone, Sparkles, CheckCircle2, ShieldAlert,
  ArrowUpDown, FolderPlus, Clock, Disc3
} from 'lucide-react';
import { cn } from '@/lib/utils';
import type { Track } from '@/types/music';
import { localMusicService, type LocalScanResult } from '@/services/localMusicService';
import { hapticSelection, hapticMedium, hapticSuccess, hapticImpact } from '@/services/haptics';
import { registerBackHandler } from '@/services/backHandler';
import { CachedImage } from './ui/CachedImage';
import MarqueeText from './ui/MarqueeText';

interface LocalMusicViewProps {
  onBack: () => void;
  onPlayTracks: (tracks: Track[], title: string) => void;
  currentTrackId?: string;
  className?: string;
}

type SortField = 'title' | 'artist' | 'dateAdded' | 'duration' | 'size';

function LocalTrackArtwork({
  src,
  title,
}: {
  src?: string;
  title: string;
}) {
  return (
    <div className="w-11 h-11 rounded-xl bg-[#09090D] border border-white/10 overflow-hidden flex-shrink-0 relative shadow-sm flex items-center justify-center select-none">
      <CachedImage
        src={src}
        alt={title}
        fallbackIconSize={16}
        className="w-full h-full object-cover"
      />
    </div>
  );
}

export default function LocalMusicView({ onBack, onPlayTracks, currentTrackId, className }: LocalMusicViewProps) {
  const [tracks, setTracks] = useState<Track[]>(() => localMusicService.getCachedTracks());
  const [isScanning, setIsScanning] = useState(false);
  const [permissionDenied, setPermissionDenied] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState<SortField>('title');
  const [sortAsc, setSortAsc] = useState(true);
  const [showSortMenu, setShowSortMenu] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [includeAllAudio, setIncludeAllAudio] = useState(false);

  // Register Android back gesture
  useEffect(() => {
    return registerBackHandler(() => {
      if (showSortMenu) {
        setShowSortMenu(false);
        return true;
      }
      onBack();
      return true;
    });
  }, [onBack, showSortMenu]);

  // Initial load: fetch cached immediately, then trigger auto-scan if empty
  useEffect(() => {
    const cached = localMusicService.getCachedTracks();
    if (cached.length > 0) {
      setTracks(cached);
    } else {
      handleScan();
    }
  }, []);

  const handleScan = async (overrideIncludeAll?: boolean) => {
    setIsScanning(true);
    hapticMedium();
    try {
      const nextIncludeAll = overrideIncludeAll ?? includeAllAudio;
      const result: LocalScanResult = await localMusicService.scanDevice(nextIncludeAll);
      setPermissionDenied(result.permissionDenied);
      if (!result.permissionDenied) {
        setTracks(result.tracks);
        if (result.tracks.length > 0) {
          hapticSuccess();
        }
      }
    } catch (err) {
      console.warn('[VEENA LocalMusicView] Scan error:', err);
    } finally {
      setIsScanning(false);
    }
  };

  const handleRequestPermission = async () => {
    hapticImpact('medium');
    const granted = await localMusicService.requestPermissions();
    if (granted) {
      await handleScan();
    }
  };

  const handleWebFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      const added = localMusicService.addWebFiles(e.target.files);
      setTracks(added);
      hapticSuccess();
    }
  };

  // Filter & Sort
  const filteredAndSortedTracks = useMemo(() => {
    let result = tracks.filter((t) => {
      if (!searchQuery.trim()) return true;
      const q = searchQuery.toLowerCase();
      return (
        t.title.toLowerCase().includes(q) ||
        t.artist.toLowerCase().includes(q) ||
        t.album.toLowerCase().includes(q) ||
        (t.formatBadge || '').toLowerCase().includes(q)
      );
    });

    result.sort((a, b) => {
      let cmp = 0;
      if (sortBy === 'title') {
        cmp = a.title.localeCompare(b.title);
      } else if (sortBy === 'artist') {
        cmp = a.artist.localeCompare(b.artist);
      } else if (sortBy === 'dateAdded') {
        cmp = (a.dateAdded || 0) - (b.dateAdded || 0);
      } else if (sortBy === 'duration') {
        cmp = a.duration - b.duration;
      } else if (sortBy === 'size') {
        cmp = (a.fileSize || 0) - (b.fileSize || 0);
      }
      return sortAsc ? cmp : -cmp;
    });

    return result;
  }, [tracks, searchQuery, sortBy, sortAsc]);

  const stats = useMemo(() => {
    const totalBytes = tracks.reduce((acc, t) => acc + (t.fileSize || 0), 0);
    const flacCount = tracks.filter((t) => (t.formatBadge || '').includes('FLAC')).length;
    return {
      totalSize: localMusicService.formatBytes(totalBytes),
      flacCount,
    };
  }, [tracks]);

  const handlePlayAll = (shuffle: boolean = false) => {
    if (filteredAndSortedTracks.length === 0) return;
    hapticMedium();
    let queueToPlay = [...filteredAndSortedTracks];
    if (shuffle) {
      queueToPlay = queueToPlay.sort(() => Math.random() - 0.5);
    }
    onPlayTracks(queueToPlay, 'Device Music');
  };

  const handleTrackClick = (index: number) => {
    hapticSelection();
    const queueToPlay = filteredAndSortedTracks.slice(index);
    onPlayTracks(queueToPlay, 'Device Music');
  };

  return (
    <div className={cn('h-full flex flex-col px-3 sm:px-6 md:px-8 py-4 short-land:py-2 space-y-4 short-land:space-y-2 select-none max-w-[1600px] mx-auto w-full', className)}>
      {/* Hidden browser file input */}
      <input
        type="file"
        ref={fileInputRef}
        multiple
        accept="audio/*"
        onChange={handleWebFileSelect}
        className="hidden"
      />

      {/* Header Bar */}
      <div className="flex items-center justify-between flex-shrink-0 gap-3">
        <div className="flex items-center gap-3">
          <button
            onClick={() => {
              hapticSelection();
              onBack();
            }}
            className="w-10 h-10 rounded-full bg-white/[0.08] hover:bg-white/[0.15] border border-white/10 flex items-center justify-center text-white/80 hover:text-white transition-all active:scale-95"
            title="Back to Library"
          >
            <ArrowLeft size={18} />
          </button>
          <div className="min-w-0">
            <div className="flex items-center gap-2 min-w-0">
              <h1 className="text-white font-extrabold text-lg sm:text-xl tracking-tight truncate">On This Device</h1>
              {stats.flacCount > 0 && (
                <span className="px-2 py-0.5 rounded-full text-[9px] font-mono font-bold tracking-wider uppercase bg-[#D4AF37]/20 border border-[#D4AF37]/40 text-[#D4AF37] whitespace-nowrap flex-shrink-0">
                  {stats.flacCount} Hi-Res
                </span>
              )}
            </div>
            <p className="text-white/40 text-xs">
              {tracks.length} songs · {stats.totalSize}
            </p>
          </div>
        </div>

        {/* Header Actions */}
        <div className="flex items-center gap-1.5 sm:gap-2 flex-shrink-0">
          <button
            onClick={() => {
              const next = !includeAllAudio;
              setIncludeAllAudio(next);
              handleScan(next);
            }}
            className={cn(
              'px-2.5 py-1.5 rounded-full text-[11px] font-semibold border transition-all active:scale-95 whitespace-nowrap',
              includeAllAudio
                ? 'bg-[#FA2D48]/15 border-[#FA2D48]/40 text-[#FA2D48]'
                : 'bg-white/[0.06] border-white/15 text-white/60 hover:text-white'
            )}
            title="Toggle call/voice recordings & short clips (<20s)"
          >
            {includeAllAudio ? 'All Audio' : 'Music Only'}
          </button>
          <button
            onClick={() => fileInputRef.current?.click()}
            className="hidden sm:inline-flex px-3 py-1.5 rounded-full text-xs font-semibold bg-white/[0.08] hover:bg-white/[0.15] border border-white/20 text-white active:scale-95 whitespace-nowrap"
          >
            + Add Files
          </button>
          <button
            onClick={() => handleScan()}
            disabled={isScanning}
            className={cn(
              'px-3 sm:px-3.5 py-1.5 rounded-full flex items-center gap-1.5 text-xs font-semibold border transition-all active:scale-95 whitespace-nowrap',
              isScanning
                ? 'bg-white/10 border-white/15 text-white/50 cursor-not-allowed'
                : 'bg-white/[0.08] hover:bg-white/[0.15] border-white/20 text-white hover:border-white/40 shadow-sm'
            )}
          >
            <RefreshCw size={13} className={cn(isScanning && 'animate-spin text-[#FA2D48]')} />
            <span>{isScanning ? 'Scanning...' : 'Rescan'}</span>
          </button>
        </div>
      </div>

      {/* Permission Denied Banner */}
      {permissionDenied && (
        <div className="bg-red-950/40 border border-red-500/40 rounded-2xl p-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 backdrop-blur-xl">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-red-500/20 border border-red-500/30 flex items-center justify-center text-red-400 flex-shrink-0">
              <ShieldAlert size={20} />
            </div>
            <div>
              <p className="text-white text-xs font-bold">Audio Storage Access Required</p>
              <p className="text-white/50 text-[11px]">Allow VEENA to read high-resolution audio files from device storage.</p>
            </div>
          </div>
          <button
            onClick={handleRequestPermission}
            className="px-4 py-2 rounded-xl bg-[#FA2D48] hover:bg-[#ff3b53] text-white text-xs font-bold tracking-wide active:scale-95 shadow-md self-end sm:self-auto"
          >
            Grant Access
          </button>
        </div>
      )}

      {/* Action + Search & Sort Controls (inline single toolbar in short-landscape) */}
      <div className="flex flex-col short-land:flex-row short-land:items-center gap-3 short-land:gap-2 flex-shrink-0">
      {/* Play & Shuffle Action Row */}
      {tracks.length > 0 && (
        <div className="flex items-center gap-3 short-land:gap-2 flex-shrink-0 short-land:w-[220px]">
          <button
            onClick={() => handlePlayAll(false)}
            className="flex-1 flex items-center justify-center gap-2 py-2.5 short-land:py-1.5 rounded-2xl short-land:rounded-xl bg-white text-black font-bold text-xs transition-all shadow-[0_4px_16px_rgba(255,255,255,0.12)] active:scale-[0.98]"
          >
            <Play size={13} fill="currentColor" />
            <span>Play</span>
          </button>
          <button
            onClick={() => handlePlayAll(true)}
            className="flex-1 flex items-center justify-center gap-2 py-2.5 short-land:py-1.5 rounded-2xl short-land:rounded-xl bg-white/[0.08] hover:bg-white/[0.14] border border-white/15 text-white font-bold text-xs transition-all active:scale-[0.98]"
          >
            <Shuffle size={13} />
            <span>Shuffle</span>
          </button>
        </div>
      )}

      {/* Search & Sort Controls */}
      <div className="flex items-center gap-2 flex-1 flex-shrink-0">
        <div className="relative flex-1 bg-black/40 backdrop-blur-2xl border border-white/15 rounded-2xl short-land:rounded-xl flex items-center px-3 py-2 short-land:py-1.5 shadow-inner">
          <Search size={14} className="text-white/40 mr-2 flex-shrink-0" />
          <input
            type="text"
            placeholder="Search local songs, artists, FLAC..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full bg-transparent text-xs text-white placeholder:text-white/30 outline-none"
          />
          {searchQuery && (
            <button
              onClick={() => setSearchQuery('')}
              className="text-white/40 hover:text-white text-xs font-bold px-1"
            >
              Clear
            </button>
          )}
        </div>

        {/* Sort Trigger */}
        <div className="relative">
          <button
            onClick={() => {
              hapticSelection();
              setShowSortMenu(!showSortMenu);
            }}
            className={cn(
              'h-10 px-3 rounded-2xl flex items-center gap-1.5 text-xs font-semibold border transition-all active:scale-95',
              showSortMenu
                ? 'bg-white/20 border-white/30 text-white'
                : 'bg-black/40 backdrop-blur-2xl border-white/15 text-white/70 hover:text-white'
            )}
          >
            <ArrowUpDown size={13} />
            <span className="capitalize hidden sm:inline">{sortBy}</span>
          </button>

          {/* Sort Dropdown */}
          {showSortMenu && (
            <>
              <div className="fixed inset-0 z-40" onClick={() => setShowSortMenu(false)} />
              <div className="absolute right-0 top-12 w-44 veena-liquid-sheet veena-sheet-in rounded-2xl p-2 shadow-2xl z-50 space-y-1">
              {(['title', 'artist', 'dateAdded', 'duration', 'size'] as SortField[]).map((f) => (
                <button
                  key={f}
                  onClick={() => {
                    hapticSelection();
                    if (sortBy === f) {
                      setSortAsc(!sortAsc);
                    } else {
                      setSortBy(f);
                      setSortAsc(true);
                    }
                    setShowSortMenu(false);
                  }}
                  className={cn(
                    'w-full px-3 py-2 rounded-xl text-left text-xs font-medium flex items-center justify-between transition-colors',
                    sortBy === f
                      ? 'bg-white/15 text-white font-bold'
                      : 'text-white/60 hover:text-white hover:bg-white/5'
                  )}
                >
                  <span className="capitalize">{f === 'dateAdded' ? 'Recent' : f}</span>
                  {sortBy === f && (
                    <span className="text-[10px] text-[#FA2D48] font-bold">
                      {sortAsc ? '▲' : '▼'}
                    </span>
                  )}
                </button>
              ))}
              </div>
            </>
          )}
        </div>
      </div>
      </div>

      {/* Tracks List (multi-column grid on foldables/tablets/desktop & short-landscape) */}
      <div className="flex-1 overflow-y-auto space-y-1.5 md:space-y-0 md:grid md:grid-cols-2 lg:grid-cols-3 md:gap-2.5 md:auto-rows-max short-land:space-y-0 short-land:grid short-land:grid-cols-2 short-land:gap-2 short-land:auto-rows-max pb-[calc(10rem+env(safe-area-inset-bottom,0px))] short-land:pb-[calc(8.5rem+env(safe-area-inset-bottom,0px))] lg:pb-28">
        {tracks.length === 0 ? (
          <div className="col-span-full flex flex-col items-center justify-center h-64 gap-3 text-center px-4">
            <div className="w-16 h-16 rounded-full bg-white/[0.05] border border-white/10 flex items-center justify-center text-white/30">
              <HardDrive size={30} />
            </div>
            <p className="text-white font-bold text-sm">No Local Music Found</p>
            <p className="text-white/40 text-xs max-w-xs">
              VEENA scans your internal storage and SD card for MP3, FLAC, WAV, and AAC music files.
            </p>
            <div className="flex items-center gap-2 mt-2">
              <button
                onClick={() => handleScan()}
                disabled={isScanning}
                className="px-4 py-2 rounded-full bg-[#FA2D48] hover:bg-[#ff3b53] text-white text-xs font-bold active:scale-95 shadow-md flex items-center gap-1.5"
              >
                <RefreshCw size={13} className={cn(isScanning && 'animate-spin')} />
                <span>{isScanning ? 'Scanning...' : 'Scan Storage'}</span>
              </button>
              <button
                onClick={() => fileInputRef.current?.click()}
                className="px-4 py-2 rounded-full bg-white/10 hover:bg-white/15 text-white text-xs font-semibold active:scale-95 border border-white/10"
              >
                Upload Audio
              </button>
            </div>
          </div>
        ) : filteredAndSortedTracks.length === 0 ? (
          <div className="col-span-full flex flex-col items-center justify-center h-48 gap-2 text-center">
            <p className="text-white/50 text-xs">No local tracks matching "{searchQuery}"</p>
            <button
              onClick={() => setSearchQuery('')}
              className="text-[#FA2D48] text-xs font-semibold hover:underline"
            >
              Clear Search
            </button>
          </div>
        ) : (
          filteredAndSortedTracks.map((tr, idx) => {
            const isFlac = (tr.formatBadge || '').includes('FLAC');
            const isWav = (tr.formatBadge || '').includes('WAV');
            const formatBadge = tr.formatBadge || 'MP3';

            const mins = Math.floor(tr.duration / 60);
            const secs = Math.floor(tr.duration % 60);
            const durationStr = `${mins}:${secs < 10 ? '0' : ''}${secs}`;

            return (
              <div
                key={tr.id}
                onClick={() => handleTrackClick(idx)}
                className={cn(
                  'border rounded-2xl p-2.5 flex items-center justify-between cursor-pointer transition-all group',
                  currentTrackId === tr.id
                    ? 'bg-[#FA2D48]/10 border-[#FA2D48]/35'
                    : 'bg-white/[0.04] hover:bg-white/[0.08] active:bg-white/[0.12] border-white/5'
                )}
              >
                <div className="flex items-center gap-3 min-w-0 flex-1">
                  <span className="text-xs font-mono text-white/30 w-5 text-center flex-shrink-0">
                    {idx + 1}
                  </span>

                  {/* Artwork */}
                  <LocalTrackArtwork
                    src={tr.artworkUrl}
                    title={tr.title}
                  />

                  {/* Title & Artist */}
                  <div className="min-w-0 flex-1">
                    <MarqueeText
                      as="p"
                      text={tr.title}
                      active={currentTrackId === tr.id}
                      className={cn(
                        'font-semibold text-xs transition-colors',
                        currentTrackId === tr.id ? 'text-[#FA2D48]' : 'text-white'
                      )}
                    />
                    <MarqueeText
                      as="p"
                      text={tr.album && tr.album !== 'Local Storage' ? `${tr.artist} · ${tr.album}` : tr.artist}
                      active={currentTrackId === tr.id}
                      className="text-[11px] text-white/40"
                    />
                  </div>
                </div>

                {/* Badges & Duration */}
                <div className="flex items-center gap-2.5 flex-shrink-0 pl-2">
                  {(isFlac || isWav) && (
                    <span
                      className={cn(
                        'px-2 py-0.5 rounded-md text-[9px] font-mono font-bold tracking-tight',
                        isFlac
                          ? 'bg-[#D4AF37]/20 border border-[#D4AF37]/40 text-[#D4AF37]'
                          : 'bg-cyan-500/20 border border-cyan-500/40 text-cyan-300'
                      )}
                    >
                      {isFlac ? 'LOSSLESS' : 'WAV'}
                    </span>
                  )}

                  <span className="text-xs font-mono text-white/40 w-10 text-right">
                    {durationStr}
                  </span>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
