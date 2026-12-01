import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  Plus, Play, Download, Trash2, FolderPlus, Music, CheckCircle2,
  HardDrive, Heart, ArrowLeft, Search, X, Shuffle, Smartphone, ChevronRight,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import type { Playlist, Track } from '@/types/music';
import {
  getAllPlaylists, getAllOfflineTracks, savePlaylist, deletePlaylist,
  deleteOfflineTrack, downloadPlaylist, getLikedPlaylist, LIKED_PLAYLIST_ID,
  removeTrackFromPlaylist, addTrackToPlaylist,
} from '@/services/offlineStorage';
import { CURATED_TRACKS, searchAll, type SearchResult } from '@/services/musicApi';
import { hapticSelection, hapticMedium, hapticSuccess, hapticLight } from '@/services/haptics';
import { registerBackHandler } from '@/services/backHandler';
import { CachedImage } from './ui/CachedImage';
import LocalMusicView from './LocalMusicView';
import { localMusicService } from '@/services/localMusicService';

interface PlaylistViewProps {
  onPlayTracks: (tracks: Track[], title: string) => void;
  className?: string;
}

export default function PlaylistView({ onPlayTracks, className }: PlaylistViewProps) {
  const [activeTab, setActiveTab] = useState<'playlists' | 'downloads'>('playlists');
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  const [likedPlaylist, setLikedPlaylist] = useState<Playlist | null>(null);
  const [offlineTracks, setOfflineTracks] = useState<Track[]>([]);
  const [selectedPlaylist, setSelectedPlaylist] = useState<Playlist | null>(null);
  const [showLocalMusic, setShowLocalMusic] = useState(false);
  const [localStats, setLocalStats] = useState(() => localMusicService.getCachedStats());

  const [showCreateModal, setShowCreateModal] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [downloadProgress, setDownloadProgress] = useState<number | null>(null);

  // Add songs track picker modal state
  const [showTrackPicker, setShowTrackPicker] = useState(false);
  const [pickerSearchQuery, setPickerSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<Track[]>([]);

  // Safe 2-step delete confirmation state
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const deleteTimeoutRef = useRef<number | null>(null);

  const [confirmDeletePlId, setConfirmDeletePlId] = useState<string | null>(null);
  const deletePlTimeoutRef = useRef<number | null>(null);

  const [confirmRemoveTrackId, setConfirmRemoveTrackId] = useState<string | null>(null);
  const removeTrackTimeoutRef = useRef<number | null>(null);

  const loadData = useCallback(async () => {
    const pls = await getAllPlaylists();
    const liked = await getLikedPlaylist();
    const off = await getAllOfflineTracks();
    setLocalStats(localMusicService.getCachedStats());

    // Filter out liked playlist from general user playlists list
    setPlaylists(pls.filter((p) => p.id !== LIKED_PLAYLIST_ID));
    setLikedPlaylist(liked);
    setOfflineTracks(off);

    setSelectedPlaylist((prev) => {
      if (!prev) return null;
      if (prev.id === LIKED_PLAYLIST_ID) return liked;
      return pls.find((p) => p.id === prev.id) || prev;
    });
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Handle back gesture for track picker modal, create modal, playlist detail, and local music sub-view
  useEffect(() => {
    return registerBackHandler(() => {
      if (showTrackPicker) {
        setShowTrackPicker(false);
        return true;
      }
      if (showCreateModal) {
        setShowCreateModal(false);
        return true;
      }
      if (showLocalMusic) {
        setShowLocalMusic(false);
        setLocalStats(localMusicService.getCachedStats());
        return true;
      }
      if (selectedPlaylist) {
        setSelectedPlaylist(null);
        return true;
      }
      return false;
    });
  }, [showTrackPicker, showCreateModal, showLocalMusic, selectedPlaylist]);

  const handleCreatePlaylist = async () => {
    if (!newTitle.trim()) return;
    hapticMedium();
    const newPl: Playlist = {
      id: 'pl_' + Date.now(),
      title: newTitle.trim(),
      description: newDesc.trim(),
      artworkUrl: 'https://images.unsplash.com/photo-1511671782779-c97d3d27a1d4?w=500&fit=crop&q=80',
      tracks: [],
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    await savePlaylist(newPl);
    setNewTitle('');
    setNewDesc('');
    setShowCreateModal(false);
    await loadData();
    setSelectedPlaylist(newPl);
  };

  const handleDeletePlaylist = async (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (confirmDeletePlId === id) {
      if (deletePlTimeoutRef.current) clearTimeout(deletePlTimeoutRef.current);
      setConfirmDeletePlId(null);
      hapticSelection();
      await deletePlaylist(id);
      if (selectedPlaylist?.id === id) {
        setSelectedPlaylist(null);
      }
      await loadData();
    } else {
      hapticLight();
      setConfirmDeletePlId(id);
      if (deletePlTimeoutRef.current) clearTimeout(deletePlTimeoutRef.current);
      deletePlTimeoutRef.current = window.setTimeout(() => {
        setConfirmDeletePlId(null);
      }, 3500);
    }
  };

  const handleDeleteOfflineTrack = async (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (confirmDeleteId === id) {
      if (deleteTimeoutRef.current) clearTimeout(deleteTimeoutRef.current);
      setConfirmDeleteId(null);
      hapticSelection();
      await deleteOfflineTrack(id);
      await loadData();
    } else {
      hapticLight();
      setConfirmDeleteId(id);
      if (deleteTimeoutRef.current) clearTimeout(deleteTimeoutRef.current);
      deleteTimeoutRef.current = window.setTimeout(() => {
        setConfirmDeleteId(null);
      }, 3500);
    }
  };

  const handleDownloadPlaylist = async (pl: Playlist, e: React.MouseEvent) => {
    e.stopPropagation();
    hapticSelection();
    setDownloadProgress(10);
    await downloadPlaylist(pl, (prog, overall) => {
      setDownloadProgress(overall);
    });
    setDownloadProgress(null);
    await loadData();
  };

  const handleRemoveTrack = async (trackId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!selectedPlaylist) return;
    if (confirmRemoveTrackId === trackId) {
      if (removeTrackTimeoutRef.current) clearTimeout(removeTrackTimeoutRef.current);
      setConfirmRemoveTrackId(null);
      hapticSelection();
      await removeTrackFromPlaylist(selectedPlaylist.id, trackId);
      await loadData();
    } else {
      hapticLight();
      setConfirmRemoveTrackId(trackId);
      if (removeTrackTimeoutRef.current) clearTimeout(removeTrackTimeoutRef.current);
      removeTrackTimeoutRef.current = window.setTimeout(() => {
        setConfirmRemoveTrackId(null);
      }, 3500);
    }
  };

  const handleAddTrackToCurrent = async (track: Track) => {
    if (!selectedPlaylist) return;
    hapticSuccess();
    await addTrackToPlaylist(selectedPlaylist.id, track);
    await loadData();
  };

  // Search in picker
  useEffect(() => {
    if (!pickerSearchQuery.trim()) {
      setSearchResults(CURATED_TRACKS as Track[]);
      return;
    }
    const timer = setTimeout(async () => {
      try {
        const results = await searchAll(pickerSearchQuery, 'lossless');
        const mapped: Track[] = results.map((r: SearchResult) => ({
          id: r.id,
          title: r.title,
          artist: r.artist,
          album: r.album,
          duration: r.duration,
          artworkUrl: r.artworkUrl,
          streamUrl: r.streamUrl,
          source: 'lossless',
          quality: 'lossless',
        }));
        setSearchResults(mapped);
      } catch {
        setSearchResults([]);
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [pickerSearchQuery]);

  // If viewing local music sub-view
  if (showLocalMusic) {
    return (
      <LocalMusicView
        onBack={() => {
          setShowLocalMusic(false);
          setLocalStats(localMusicService.getCachedStats());
        }}
        onPlayTracks={onPlayTracks}
        className={className}
      />
    );
  }

  // If viewing a single playlist detail
  if (selectedPlaylist) {
    const isLiked = selectedPlaylist.id === LIKED_PLAYLIST_ID;
    return (
      <div className={cn('h-full flex flex-col px-3 sm:px-6 md:px-8 py-4 short-land:py-2 space-y-4 short-land:space-y-2 select-none max-w-[1600px] mx-auto w-full', className)}>
        {/* Navigation & Actions */}
        <div className="flex items-center justify-between flex-shrink-0">
          <button
            onClick={() => {
              hapticSelection();
              setSelectedPlaylist(null);
            }}
            className="flex items-center gap-1.5 px-3 py-1.5 short-land:py-1 rounded-full bg-white/10 hover:bg-white/15 text-xs font-semibold text-white transition-all active:scale-95 cursor-pointer z-10"
          >
            <ArrowLeft size={14} className="pointer-events-none" />
            <span className="pointer-events-none">Back to Library</span>
          </button>

          <button
            onClick={() => setShowTrackPicker(true)}
            className="flex items-center gap-1.5 px-3.5 py-1.5 short-land:py-1 rounded-full bg-[#FA2D48] hover:bg-[#ff3b53] text-xs font-bold text-white transition-all active:scale-95 shadow-md"
          >
            <Plus size={14} />
            <span>Add Songs</span>
          </button>
        </div>

        <div className="flex-1 min-h-0 flex flex-col short-land:flex-row short-land:gap-4 space-y-4 short-land:space-y-0">
        {/* Playlist Banner Header */}
        <div className="flex items-center short-land:flex-col short-land:items-start gap-4 short-land:gap-2.5 bg-black/40 backdrop-blur-2xl p-4 short-land:p-3 rounded-3xl short-land:rounded-2xl border border-white/15 shadow-[0_8px_30px_rgba(0,0,0,0.5),inset_0_1px_1.5px_rgba(255,255,255,0.2)] flex-shrink-0 short-land:w-[36%] short-land:overflow-y-auto">
          <div className="w-20 h-20 sm:w-24 sm:h-24 short-land:w-16 short-land:h-16 rounded-2xl bg-black/40 overflow-hidden flex-shrink-0 shadow-xl border border-white/10 flex items-center justify-center">
            {isLiked ? (
              <div className="w-full h-full bg-white/[0.08] backdrop-blur-2xl border border-white/20 flex items-center justify-center shadow-[0_8px_24px_rgba(0,0,0,0.5),inset_0_1px_1.5px_rgba(255,255,255,0.25)]">
                <Heart size={32} strokeWidth={1.5} className="text-white/90" />
              </div>
            ) : (
              <CachedImage
                src={selectedPlaylist.artworkUrl}
                alt={selectedPlaylist.title}
                className="w-full h-full object-cover"
              />
            )}
          </div>

          <div className="flex-1 min-w-0 space-y-1">
            <span className="text-[10px] font-bold text-[#FA2D48] uppercase tracking-wider">
              {isLiked ? 'Favorites Collection' : 'Custom Playlist'}
            </span>
            <h2 className="text-white font-extrabold text-lg sm:text-xl truncate tracking-tight">
              {selectedPlaylist.title}
            </h2>
            <p className="text-white/40 text-xs">
              {selectedPlaylist.tracks.length} tracks {selectedPlaylist.description ? `· ${selectedPlaylist.description}` : ''}
            </p>

            <div className="flex items-center gap-2 pt-1">
              <button
                disabled={selectedPlaylist.tracks.length === 0}
                onClick={() => {
                  hapticMedium();
                  onPlayTracks(selectedPlaylist.tracks, selectedPlaylist.title);
                }}
                className={cn(
                  'flex items-center gap-1.5 px-4 py-1.5 rounded-full text-xs font-bold transition-all shadow-md active:scale-95',
                  selectedPlaylist.tracks.length > 0
                    ? 'bg-white text-black hover:bg-white/90'
                    : 'bg-white/10 text-white/30 cursor-not-allowed'
                )}
              >
                <Play size={12} fill="currentColor" />
                <span>Play</span>
              </button>

              <button
                disabled={selectedPlaylist.tracks.length === 0}
                onClick={(e) => handleDownloadPlaylist(selectedPlaylist, e)}
                className="p-1.5 rounded-full bg-white/10 hover:bg-white/15 text-white/70 hover:text-white transition-colors"
                title="Download for offline"
              >
                <Download size={14} />
              </button>
            </div>
          </div>
        </div>

        {/* Tracks List */}
        <div className="flex-1 min-h-0 overflow-y-auto space-y-1.5 pb-[calc(8rem+env(safe-area-inset-bottom,0px))] short-land:pb-[calc(6.5rem+env(safe-area-inset-bottom,0px))] lg:pb-28">
          {selectedPlaylist.tracks.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-48 gap-3 text-center">
              <Music size={32} className="text-white/20" />
              <p className="text-white/40 text-sm">
                This playlist has no songs yet.<br />
                <span className="text-white/25 text-xs">Tap "+ Add Songs" to choose music from your library.</span>
              </p>
              <button
                onClick={() => setShowTrackPicker(true)}
                className="mt-2 px-4 py-2 rounded-full bg-[#FA2D48] text-white text-xs font-bold active:scale-95 shadow-md"
              >
                + Add Songs Now
              </button>
            </div>
          ) : (
            selectedPlaylist.tracks.map((tr, idx) => (
              <div
                key={tr.id}
                onClick={() => onPlayTracks(selectedPlaylist.tracks.slice(idx), selectedPlaylist.title)}
                className="bg-white/[0.04] hover:bg-white/[0.08] border border-white/5 rounded-2xl p-2.5 flex items-center justify-between cursor-pointer transition-all group"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span className="text-xs font-mono text-white/30 w-4 text-center">
                    {idx + 1}
                  </span>
                  <div className="w-10 h-10 rounded-xl bg-white/5 overflow-hidden flex-shrink-0">
                    <CachedImage src={tr.artworkUrl} alt={tr.title} className="w-full h-full object-cover" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-white font-semibold text-xs truncate">{tr.title}</p>
                    <p className="text-white/40 text-[11px] truncate">{tr.artist}</p>
                  </div>
                </div>

                <div className="flex items-center gap-3 pl-2 flex-shrink-0">
                  <span className="text-white/30 text-[11px] font-mono">
                    {Math.floor(tr.duration / 60)}:{(tr.duration % 60).toString().padStart(2, '0')}
                  </span>
                  <button
                    onClick={(e) => handleRemoveTrack(tr.id, e)}
                    className={cn(
                      'px-2.5 py-1 rounded-xl text-xs font-semibold transition-all flex items-center gap-1 active:scale-95 shadow-sm',
                      confirmRemoveTrackId === tr.id
                        ? 'bg-[#FA2D48] text-white shadow-[0_0_12px_rgba(250,45,72,0.5)] animate-pulse'
                        : 'text-white/40 hover:text-red-400 hover:bg-red-500/10 border border-transparent hover:border-white/10'
                    )}
                    title={confirmRemoveTrackId === tr.id ? 'Tap again to remove from playlist' : 'Remove from playlist'}
                  >
                    <Trash2 size={14} />
                    {confirmRemoveTrackId === tr.id && <span className="text-[10px] font-bold">Remove?</span>}
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
        </div>

        {/* Track Picker Modal */}
        {showTrackPicker && (
          <div className="fixed inset-0 z-[250] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/80 backdrop-blur-md animate-in fade-in duration-200">
            <div className="absolute inset-0" onClick={() => setShowTrackPicker(false)} />
            <div className="relative z-10 w-full max-w-md max-h-[85vh] rounded-t-3xl sm:rounded-3xl bg-black/60 backdrop-blur-3xl border border-white/20 shadow-[0_24px_80px_rgba(0,0,0,0.95),inset_0_1px_1.5px_rgba(255,255,255,0.3)] flex flex-col p-5 space-y-4">
              <div className="flex items-center justify-between border-b border-white/[0.08] pb-3 flex-shrink-0">
                <div className="flex items-center gap-2">
                  <Plus size={16} className="text-[#FA2D48]" />
                  <h3 className="text-white font-bold text-base">Add Songs to {selectedPlaylist.title}</h3>
                </div>
                <button
                  onClick={() => setShowTrackPicker(false)}
                  className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/15 flex items-center justify-center text-white/60 hover:text-white"
                >
                  <X size={16} />
                </button>
              </div>

              {/* Search input in picker */}
              <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-white/[0.06] border border-white/10">
                <Search size={14} className="text-white/40" />
                <input
                  type="text"
                  placeholder="Search music to add..."
                  value={pickerSearchQuery}
                  onChange={(e) => setPickerSearchQuery(e.target.value)}
                  className="w-full bg-transparent text-xs text-white placeholder:text-white/30 outline-none"
                />
              </div>

              {/* Song list to add */}
              <div className="space-y-1.5 overflow-y-auto flex-1 pr-1">
                {searchResults.map((tr) => {
                  const alreadyIn = selectedPlaylist.tracks.some((t) => t.id === tr.id);
                  return (
                    <div
                      key={tr.id}
                      className="flex items-center justify-between p-2 rounded-xl bg-white/[0.04] border border-white/5"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <CachedImage src={tr.artworkUrl} alt={tr.title} className="w-9 h-9 rounded-lg object-cover flex-shrink-0" />
                        <div className="min-w-0">
                          <p className="text-white text-xs font-semibold truncate">{tr.title}</p>
                          <p className="text-white/40 text-[10px] truncate">{tr.artist}</p>
                        </div>
                      </div>

                      <button
                        disabled={alreadyIn}
                        onClick={() => handleAddTrackToCurrent(tr)}
                        className={cn(
                          'px-2.5 py-1 rounded-full text-xs font-semibold transition-all flex items-center gap-1 flex-shrink-0',
                          alreadyIn
                            ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30'
                            : 'bg-[#FA2D48] text-white hover:bg-[#ff3b53] active:scale-95'
                        )}
                      >
                        {alreadyIn ? (
                          <>
                            <CheckCircle2 size={12} />
                            <span>Added</span>
                          </>
                        ) : (
                          <>
                            <Plus size={12} />
                            <span>Add</span>
                          </>
                        )}
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  // Main Library View (Tabs: Playlists / Downloads)
  return (
    <div className={cn('h-full flex flex-col px-3 sm:px-6 md:px-8 py-4 short-land:py-2 space-y-4 short-land:space-y-2.5 select-none max-w-[1600px] mx-auto w-full', className)}>
      {/* Top Header + Inline Segmented Control in short-landscape */}
      <div className="flex flex-col short-land:flex-row short-land:items-center short-land:justify-between gap-3 short-land:gap-2 flex-shrink-0">
        <div className="flex items-center justify-between short-land:justify-start short-land:gap-3">
          <div>
            <h1 className="text-white font-bold text-lg short-land:text-base tracking-tight">Library</h1>
            <p className="text-white/40 text-xs short-land:hidden">Playlists & downloads</p>
          </div>

          <button
            onClick={() => {
              hapticSelection();
              setShowCreateModal(true);
            }}
            className="short-land:hidden px-3.5 py-1.5 rounded-full flex items-center gap-1.5 text-xs font-semibold text-white bg-[#FA2D48] hover:bg-[#ff3b53] transition-all active:scale-95 shadow-sm"
          >
            <Plus size={14} />
            <span>New Playlist</span>
          </button>
        </div>

        {/* Tabs (Segmented Control) */}
        <div className="flex gap-1.5 p-1.5 short-land:p-1 short-land:w-[270px] bg-black/40 backdrop-blur-2xl rounded-2xl short-land:rounded-xl flex-shrink-0 border border-white/15 shadow-[0_8px_32px_rgba(0,0,0,0.5),inset_0_1px_1.5px_rgba(255,255,255,0.2)]">
          <button
            onClick={() => {
              hapticSelection();
              setActiveTab('playlists');
            }}
            className={cn(
              'flex-1 py-2 short-land:py-1 rounded-xl short-land:rounded-lg text-xs short-land:text-[11px] font-semibold transition-all whitespace-nowrap px-2',
              activeTab === 'playlists'
                ? 'bg-white/[0.18] backdrop-blur-xl border border-white/25 shadow-sm text-white font-bold'
                : 'text-white/60 hover:text-white border border-transparent'
            )}
          >
            Playlists ({playlists.length + (likedPlaylist ? 1 : 0)})
          </button>
          <button
            onClick={() => {
              hapticSelection();
              setActiveTab('downloads');
            }}
            className={cn(
              'flex-1 py-2 short-land:py-1 rounded-xl short-land:rounded-lg text-xs short-land:text-[11px] font-semibold transition-all flex items-center justify-center gap-1.5 whitespace-nowrap px-2',
              activeTab === 'downloads'
                ? 'bg-white/[0.18] backdrop-blur-xl border border-white/25 shadow-sm text-white font-bold'
                : 'text-white/60 hover:text-white border border-transparent'
            )}
          >
            <Download size={13} strokeWidth={1.5} />
            <span>Downloads ({offlineTracks.length})</span>
          </button>
        </div>

        <button
          onClick={() => {
            hapticSelection();
            setShowCreateModal(true);
          }}
          className="hidden short-land:flex px-3 py-1.5 rounded-full items-center gap-1 text-xs font-semibold text-white bg-[#FA2D48] hover:bg-[#ff3b53] transition-all active:scale-95 shadow-sm flex-shrink-0"
        >
          <Plus size={13} />
          <span>New</span>
        </button>
      </div>

      {/* Download progress banner */}
      {downloadProgress !== null && (
        <div className="bg-white/[0.06] rounded-xl p-3 space-y-1.5 border border-[#FA2D48]/30">
          <div className="flex justify-between text-xs text-[#FA2D48]">
            <span>Downloading playlist to offline storage...</span>
            <span className="font-mono">{downloadProgress}%</span>
          </div>
          <div className="w-full bg-white/10 h-1.5 rounded-full overflow-hidden">
            <div className="bg-[#FA2D48] h-full transition-all duration-300" style={{ width: `${downloadProgress}%` }} />
          </div>
        </div>
      )}

      {/* Content list (multi-column grid on foldables/tablets/desktop & short-landscape) */}
      <div className="flex-1 overflow-y-auto space-y-2.5 md:space-y-0 md:grid md:grid-cols-2 lg:grid-cols-3 md:gap-3 md:auto-rows-max short-land:space-y-0 short-land:grid short-land:grid-cols-2 md:short-land:grid-cols-3 short-land:gap-2.5 short-land:auto-rows-max pb-[calc(8rem+env(safe-area-inset-bottom,0px))] short-land:pb-[calc(6.5rem+env(safe-area-inset-bottom,0px))] lg:pb-28">
        {activeTab === 'playlists' ? (
          <>
            {/* On This Device (Local Storage Hub Card) */}
            <div
              onClick={() => {
                hapticSelection();
                setShowLocalMusic(true);
              }}
              className="bg-black/40 backdrop-blur-2xl border border-white/15 shadow-[0_8px_30px_rgba(0,0,0,0.5),inset_0_1px_1.5px_rgba(255,255,255,0.2)] rounded-2xl p-3.5 flex items-center gap-3.5 cursor-pointer hover:border-white/30 transition-all group active:scale-[0.99]"
            >
              <div className="w-12 h-12 rounded-xl bg-white/[0.08] backdrop-blur-2xl border border-white/20 flex items-center justify-center flex-shrink-0 shadow-[0_8px_24px_rgba(0,0,0,0.5),inset_0_1px_1.5px_rgba(255,255,255,0.25)]">
                <HardDrive size={20} strokeWidth={1.5} className="text-white/90" />
              </div>

              <div className="flex-1 min-w-0">
                <h3 className="text-white font-bold text-sm truncate">On This Device</h3>
                <p className="text-white/50 text-xs truncate">
                  {localStats.count > 0 ? `${localStats.count} songs · ${localStats.totalSizeFormatted}` : 'Audio files on this device'}
                </p>
              </div>

              <div className="flex items-center gap-1 text-white/40 group-hover:text-white transition-colors">
                <ChevronRight size={18} />
              </div>
            </div>

            {/* Pinned Liked Songs Card */}
            {likedPlaylist && (
              <div
                onClick={() => {
                  hapticSelection();
                  setSelectedPlaylist(likedPlaylist);
                }}
                className="bg-black/40 backdrop-blur-2xl border border-white/15 shadow-[0_8px_30px_rgba(0,0,0,0.5),inset_0_1px_1.5px_rgba(255,255,255,0.2)] rounded-2xl p-3.5 flex items-center gap-3.5 cursor-pointer hover:border-white/30 transition-all group active:scale-[0.99]"
              >
                <div className="w-12 h-12 rounded-xl bg-white/[0.08] backdrop-blur-2xl border border-white/20 flex items-center justify-center flex-shrink-0 shadow-[0_8px_24px_rgba(0,0,0,0.5),inset_0_1px_1.5px_rgba(255,255,255,0.25)]">
                  <Heart size={20} strokeWidth={1.5} className="text-white/90" />
                </div>
                <div className="flex-1 min-w-0">
                  <h3 className="text-white font-bold text-sm truncate">Liked Songs</h3>
                  <p className="text-white/50 text-xs truncate">
                    {likedPlaylist.tracks.length} saved favorites
                  </p>
                </div>
                <div className="flex items-center gap-1 text-white/50 group-hover:text-white transition-colors">
                  <Play size={16} fill="currentColor" />
                </div>
              </div>
            )}

            {/* Custom User Playlists */}
            {playlists.length === 0 && !likedPlaylist ? (
              <div className="col-span-full flex flex-col items-center justify-center h-48 gap-3 text-center">
                <FolderPlus size={32} className="text-white/20" />
                <p className="text-white/40 text-sm">
                  No custom playlists yet.<br />
                  <span className="text-white/25 text-xs">Create one to organize your favorite records.</span>
                </p>
              </div>
            ) : (
              playlists.map((pl) => (
                <div
                  key={pl.id}
                  onClick={() => {
                    hapticSelection();
                    setSelectedPlaylist(pl);
                  }}
                  className="bg-black/40 backdrop-blur-2xl border border-white/15 shadow-[0_8px_24px_rgba(0,0,0,0.4),inset_0_1px_1px_rgba(255,255,255,0.15)] rounded-2xl p-3 flex items-center gap-3.5 cursor-pointer hover:border-white/30 transition-all group active:scale-[0.99]"
                >
                  <div className="w-12 h-12 rounded-xl bg-white/5 overflow-hidden flex-shrink-0">
                    <CachedImage src={pl.artworkUrl} alt={pl.title} className="w-full h-full object-cover" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <h3 className="text-white font-semibold text-sm truncate">{pl.title}</h3>
                    <p className="text-white/40 text-xs truncate">
                      {pl.tracks.length} tracks {pl.description ? `· ${pl.description}` : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 flex-shrink-0">
                    <button
                      onClick={(e) => handleDownloadPlaylist(pl, e)}
                      className="p-2 rounded-xl bg-white/[0.08] hover:bg-white/[0.15] border border-white/10 text-white/70 hover:text-white transition-all active:scale-95 shadow-sm"
                      aria-label="Download for offline"
                      title="Download for offline"
                    >
                      <Download size={14} />
                    </button>
                    <button
                      onClick={(e) => handleDeletePlaylist(pl.id, e)}
                      className={cn(
                        'px-2.5 py-1.5 rounded-xl text-xs font-semibold transition-all flex items-center gap-1 active:scale-95 shadow-sm',
                        confirmDeletePlId === pl.id
                          ? 'bg-[#FA2D48] text-white shadow-[0_0_12px_rgba(250,45,72,0.5)] animate-pulse'
                          : 'bg-white/[0.08] hover:bg-red-500/20 text-white/60 hover:text-red-400 border border-white/10'
                      )}
                      aria-label="Delete playlist"
                      title={confirmDeletePlId === pl.id ? 'Tap again to delete playlist' : 'Delete playlist'}
                    >
                      <Trash2 size={14} />
                      {confirmDeletePlId === pl.id && <span className="text-[11px] font-bold">Delete?</span>}
                    </button>
                  </div>
                </div>
              ))
            )}
          </>
        ) : offlineTracks.length === 0 ? (
          <div className="col-span-full flex flex-col items-center justify-center h-48 gap-3 text-center">
            <Download size={32} strokeWidth={1.5} className="text-white/20" />
            <p className="text-white/40 text-sm">
              Your downloads are empty.<br />
              <span className="text-white/25 text-xs">Download any song or playlist to save it for offline listening.</span>
            </p>
          </div>
        ) : (
          offlineTracks.map((tr) => (
            <div
              key={tr.id}
              onClick={() => onPlayTracks([tr], tr.title)}
              className="bg-black/40 backdrop-blur-2xl border border-white/15 shadow-[0_8px_24px_rgba(0,0,0,0.4),inset_0_1px_1px_rgba(255,255,255,0.15)] rounded-2xl p-3 flex items-center gap-3 cursor-pointer hover:border-white/30 transition-all group"
            >
              <div className="w-10 h-10 rounded-xl bg-white/5 overflow-hidden flex-shrink-0">
                <CachedImage src={tr.artworkUrl} alt={tr.title} className="w-full h-full object-cover" />
              </div>
              <div className="flex-1 min-w-0">
                <h3 className="text-white font-semibold text-sm truncate">{tr.title}</h3>
                <p className="text-white/40 text-xs truncate">{tr.artist}</p>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-emerald-400 text-[10px] flex items-center gap-1 font-medium">
                  <CheckCircle2 size={11} /> Saved
                </span>
                <button
                  onClick={(e) => handleDeleteOfflineTrack(tr.id, e)}
                  className={cn(
                    'px-3 py-1.5 rounded-xl text-xs font-semibold transition-all flex items-center gap-1.5 active:scale-95 shadow-sm',
                    confirmDeleteId === tr.id
                      ? 'bg-[#FA2D48] text-white shadow-[0_0_16px_rgba(250,45,72,0.6)] animate-pulse border border-[#FA2D48]'
                      : 'bg-white/[0.08] hover:bg-red-500/20 text-white/80 hover:text-red-400 border border-white/20'
                  )}
                  aria-label="Delete from offline storage"
                  title={confirmDeleteId === tr.id ? 'Tap again to delete' : 'Delete song from downloads'}
                >
                  <Trash2 size={13} className={confirmDeleteId === tr.id ? 'text-white' : 'text-red-400'} />
                  <span className="text-[11px] font-bold">
                    {confirmDeleteId === tr.id ? 'Confirm?' : 'Remove'}
                  </span>
                </button>
              </div>
            </div>
          ))
        )}
      </div>

      {/* Create Playlist Modal */}
      {showCreateModal && (
        <div className="fixed inset-0 z-[250] flex items-center justify-center p-4 bg-black/80 backdrop-blur-md animate-in fade-in duration-200">
          <div className="absolute inset-0" onClick={() => setShowCreateModal(false)} />
          <div className="relative z-10 bg-black/60 backdrop-blur-3xl border border-white/20 rounded-3xl w-full max-w-sm p-5 space-y-4 shadow-[0_24px_80px_rgba(0,0,0,0.95),inset_0_1px_1.5px_rgba(255,255,255,0.3)]">
            <h2 className="text-white font-bold text-sm">Create New Playlist</h2>
            <div className="space-y-3">
              <input
                type="text"
                placeholder="Playlist Title"
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                className="w-full bg-white/[0.08] rounded-xl px-3.5 py-2.5 text-sm text-white placeholder:text-white/30 outline-none border border-white/15 focus:border-[#FA2D48]"
                autoFocus
              />
              <input
                type="text"
                placeholder="Description (optional)"
                value={newDesc}
                onChange={(e) => setNewDesc(e.target.value)}
                className="w-full bg-white/[0.08] rounded-xl px-3.5 py-2.5 text-sm text-white placeholder:text-white/30 outline-none border border-white/15 focus:border-[#FA2D48]"
              />
            </div>
            <div className="flex gap-2">
              <button
                onClick={() => setShowCreateModal(false)}
                className="flex-1 py-2.5 rounded-full bg-white/10 hover:bg-white/15 text-xs text-white/70 hover:text-white font-semibold"
              >
                Cancel
              </button>
              <button
                onClick={handleCreatePlaylist}
                className="flex-1 py-2.5 rounded-full bg-[#FA2D48] hover:bg-[#ff3b53] text-white font-semibold text-xs shadow-md"
              >
                Create
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
