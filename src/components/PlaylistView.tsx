import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  Plus, Play, Download, Trash2, FolderPlus, Music, CheckCircle2,
  HardDrive, Heart, ArrowLeft, Search, X, Shuffle, Smartphone, ChevronRight, Pencil, Link2,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import type { Playlist, Track } from '@/types/music';
import {
  getAllPlaylists, getAllOfflineTracks, savePlaylist, deletePlaylist, renamePlaylist,
  deleteOfflineTrack, downloadPlaylist, getLikedPlaylist, LIKED_PLAYLIST_ID,
  removeTrackFromPlaylist, addTrackToPlaylist, getPlaylistNameError,
} from '@/services/offlineStorage';
import { CURATED_TRACKS, searchAll, buildTrack, type SearchResult } from '@/services/musicApi';
import { VEENA_DEFAULT_ARTWORK } from '@/services/saavnApi';
import { hapticSelection, hapticMedium, hapticSuccess, hapticLight } from '@/services/haptics';
import { registerBackHandler } from '@/services/backHandler';
import { CachedImage } from './ui/CachedImage';
import MarqueeText from './ui/MarqueeText';
import LocalMusicView from './LocalMusicView';
import ImportPlaylistModal from './ImportPlaylistModal';
import { localMusicService } from '@/services/localMusicService';

interface PlaylistViewProps {
  onPlayTrack: (track: Track) => void;
  onPlayTracks: (tracks: Track[], title: string) => void;
  currentTrackId?: string;
  playlistRequest?: number;
  className?: string;
}

export default function PlaylistView({ onPlayTrack, onPlayTracks, currentTrackId, playlistRequest, className }: PlaylistViewProps) {
  const [activeTab, setActiveTab] = useState<'playlists' | 'downloads'>('playlists');
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  const [likedPlaylist, setLikedPlaylist] = useState<Playlist | null>(null);
  const [offlineTracks, setOfflineTracks] = useState<Track[]>([]);
  const [selectedPlaylist, setSelectedPlaylist] = useState<Playlist | null>(null);
  const [showLocalMusic, setShowLocalMusic] = useState(false);
  const [localStats, setLocalStats] = useState(() => localMusicService.getCachedStats());

  const [showCreateModal, setShowCreateModal] = useState(false);
  const [showImportModal, setShowImportModal] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [renameTarget, setRenameTarget] = useState<Playlist | null>(null);
  const [renameTitle, setRenameTitle] = useState('');
  const [createError, setCreateError] = useState<string | null>(null);
  const [renameError, setRenameError] = useState<string | null>(null);
  const [downloadProgress, setDownloadProgress] = useState<number | null>(null);

  // Add songs track picker modal state
  const [showTrackPicker, setShowTrackPicker] = useState(false);
  const [pickerSearchQuery, setPickerSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<Track[]>([]);
  const libraryScrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!playlistRequest) return;
    setActiveTab('playlists');
    setSelectedPlaylist(null);
    setShowLocalMusic(false);
    setShowCreateModal(false);
    setShowImportModal(false);
    setShowTrackPicker(false);
    setRenameTarget(null);
    libraryScrollRef.current?.scrollTo({ top: 0 });
  }, [playlistRequest]);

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

    // Filter out liked playlist from general user playlists list and sort most recently updated first
    setPlaylists(
      pls
        .filter((p) => p.id !== LIKED_PLAYLIST_ID)
        .sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0))
    );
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
    const onRefresh = () => { loadData(); };
    window.addEventListener('veena_taste_updated', onRefresh);
    window.addEventListener('veena_playlists_updated', onRefresh);
    return () => {
      window.removeEventListener('veena_taste_updated', onRefresh);
      window.removeEventListener('veena_playlists_updated', onRefresh);
      if (deleteTimeoutRef.current) clearTimeout(deleteTimeoutRef.current);
      if (deletePlTimeoutRef.current) clearTimeout(deletePlTimeoutRef.current);
      if (removeTrackTimeoutRef.current) clearTimeout(removeTrackTimeoutRef.current);
    };
  }, [loadData]);

  // Handle back gesture for track picker modal & create/rename modal at high priority, playlist detail & local music at tab priority
  useEffect(() => {
    if (!showTrackPicker && !showCreateModal && !renameTarget) return;
    return registerBackHandler(() => {
      if (renameTarget) {
        setRenameTarget(null);
        return true;
      }
      if (showTrackPicker) {
        setShowTrackPicker(false);
        return true;
      }
      if (showCreateModal) {
        setShowCreateModal(false);
        return true;
      }
      return false;
    }, 250);
  }, [showTrackPicker, showCreateModal, renameTarget]);

  const openRenameModal = (pl: Playlist, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    if (pl.id === LIKED_PLAYLIST_ID) return;
    hapticSelection();
    setRenameTarget(pl);
    setRenameTitle(pl.title);
    setRenameError(null);
  };

  const handleRenameSubmit = async () => {
    if (!renameTarget || !renameTitle.trim()) return;
    const err = getPlaylistNameError(playlists, renameTitle, renameTarget.id);
    if (err) {
      setRenameError(err);
      return;
    }
    try {
      const updated = await renamePlaylist(renameTarget.id, renameTitle.trim());
      hapticSuccess();
      if (updated && selectedPlaylist?.id === updated.id) {
        setSelectedPlaylist(updated);
      }
      setRenameTarget(null);
      setRenameError(null);
      await loadData();
    } catch (e: any) {
      setRenameError(e?.message || 'A playlist with this name already exists');
    }
  };

  const renderRenameModal = () =>
    renameTarget ? (
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Rename Playlist"
        className="fixed inset-0 z-[260] flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm veena-fade-in"
      >
        <div className="absolute inset-0" onClick={() => setRenameTarget(null)} />
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleRenameSubmit();
          }}
          className="relative z-10 veena-liquid-sheet veena-sheet-in rounded-3xl w-full max-w-sm p-5 space-y-4"
        >
          <h2 className="text-white font-bold text-sm">Rename Playlist</h2>
          <div className="space-y-1.5">
            <input
              type="text"
              placeholder="Playlist Name"
              value={renameTitle}
              onChange={(e) => {
                const v = e.target.value;
                setRenameTitle(v);
                setRenameError(getPlaylistNameError(playlists, v, renameTarget.id));
              }}
              className="w-full bg-white/[0.08] rounded-xl px-3.5 py-2.5 text-sm text-white placeholder:text-white/30 outline-none border border-white/15 focus:border-[#FA2D48]"
              autoFocus
            />
            {renameError && <p className="text-xs text-rose-400 px-0.5">{renameError}</p>}
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setRenameTarget(null)}
              className="flex-1 py-2.5 rounded-full bg-white/10 hover:bg-white/15 text-xs text-white/70 hover:text-white font-semibold"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!renameTitle.trim() || Boolean(renameError)}
              className="flex-1 py-2.5 rounded-full bg-[#FA2D48] hover:bg-[#ff3b53] disabled:opacity-40 text-white font-semibold text-xs shadow-md"
            >
              Save
            </button>
          </div>
        </form>
      </div>
    ) : null;

  useEffect(() => {
    return registerBackHandler(() => {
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
    }, 10);
  }, [showLocalMusic, selectedPlaylist]);

  const handleCreatePlaylist = async () => {
    if (!newTitle.trim()) return;
    const err = getPlaylistNameError(playlists, newTitle);
    if (err) {
      setCreateError(err);
      return;
    }
    try {
      hapticMedium();
      const newPl: Playlist = {
        id: 'pl_' + Date.now(),
        title: newTitle.trim().replace(/\s+/g, ' '),
        description: newDesc.trim(),
        artworkUrl: VEENA_DEFAULT_ARTWORK,
        tracks: [],
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };
      const saved = await savePlaylist(newPl);
      setNewTitle('');
      setNewDesc('');
      setCreateError(null);
      setShowCreateModal(false);
      await loadData();
      setSelectedPlaylist(saved);
    } catch (err: any) {
      setCreateError(err?.message || 'A playlist with this name already exists');
    }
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
    try {
      await downloadPlaylist(pl, (_prog, overall) => {
        setDownloadProgress(overall);
      });
      await loadData();
    } catch (err) {
      console.warn('Playlist download failed:', err);
    } finally {
      setDownloadProgress(null);
    }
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

  // Search in picker (preserve full ytVideoId & artwork upgrades via buildTrack)
  useEffect(() => {
    if (!pickerSearchQuery.trim()) {
      setSearchResults(CURATED_TRACKS as Track[]);
      return;
    }
    let active = true;
    const timer = setTimeout(async () => {
      try {
        const results = await searchAll(pickerSearchQuery, 'lossless');
        const mapped = await Promise.all(results.map((r: SearchResult) => buildTrack(r, 'lossless')));
        if (active) setSearchResults(mapped);
      } catch {
        if (active) setSearchResults([]);
      }
    }, 300);
    return () => {
      active = false;
      clearTimeout(timer);
    };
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
        currentTrackId={currentTrackId}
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
        <div className="flex items-center justify-between gap-2 flex-shrink-0">
          <button
            onClick={() => {
              hapticSelection();
              setSelectedPlaylist(null);
            }}
            className="flex items-center gap-1.5 px-3 py-1.5 short-land:py-1 rounded-full bg-white/10 hover:bg-white/15 text-xs font-semibold text-white transition-all active:scale-95 cursor-pointer z-10 whitespace-nowrap shrink-0"
          >
            <ArrowLeft size={14} className="pointer-events-none shrink-0" />
            <span className="pointer-events-none">Back to Library</span>
          </button>

          <button
            onClick={() => setShowTrackPicker(true)}
            className="flex items-center gap-1.5 px-3.5 py-1.5 short-land:py-1 rounded-full bg-[#FA2D48] hover:bg-[#ff3b53] text-xs font-bold text-white transition-all active:scale-95 shadow-md whitespace-nowrap shrink-0"
          >
            <Plus size={14} className="shrink-0" />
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
            <MarqueeText
              as="h2"
              text={selectedPlaylist.title}
              active={!!currentTrackId && selectedPlaylist.tracks.some((t) => t.id === currentTrackId)}
              className="text-white font-extrabold text-lg sm:text-xl tracking-tight"
            />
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
                disabled={selectedPlaylist.tracks.length === 0 || downloadProgress !== null}
                onClick={(e) => handleDownloadPlaylist(selectedPlaylist, e)}
                className="p-2 -m-0.5 rounded-full bg-white/10 hover:bg-white/15 text-white/70 hover:text-white transition-colors disabled:opacity-40"
                title="Download for offline"
              >
                <Download size={14} />
              </button>

              {!isLiked && (
                <button
                  onClick={(e) => openRenameModal(selectedPlaylist, e)}
                  className="p-2 -m-0.5 rounded-full bg-white/10 hover:bg-white/15 text-white/70 hover:text-white transition-colors"
                  aria-label="Rename playlist"
                  title="Rename playlist"
                >
                  <Pencil size={13} />
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Detail Download Progress Banner */}
        {downloadProgress !== null && (
          <div className="bg-white/[0.06] rounded-xl p-3 space-y-1.5 border border-[#FA2D48]/30 flex-shrink-0">
            <div className="flex justify-between text-xs text-[#FA2D48]">
              <span>Downloading playlist to offline storage...</span>
              <span className="font-mono">{downloadProgress}%</span>
            </div>
            <div className="w-full bg-white/10 h-1.5 rounded-full overflow-hidden">
              <div className="bg-[#FA2D48] h-full transition-all duration-300" style={{ width: `${downloadProgress}%` }} />
            </div>
          </div>
        )}

        {/* Tracks List */}
        <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-y-contain touch-pan-y space-y-1.5 pb-[calc(10rem+env(safe-area-inset-bottom,0px))] short-land:pb-[calc(8.5rem+env(safe-area-inset-bottom,0px))] lg:pb-28">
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
                key={`${tr.id}_${idx}`}
                onClick={() => onPlayTracks(selectedPlaylist.tracks.slice(idx), selectedPlaylist.title)}
                className="veena-list-row bg-white/[0.04] hover:bg-white/[0.08] border border-white/5 rounded-2xl p-2.5 flex items-center justify-between cursor-pointer transition-colors group"
              >
                <div className="flex items-center gap-3 min-w-0 flex-1">
                  <span className="text-xs font-mono text-white/30 w-4 text-center shrink-0">
                    {idx + 1}
                  </span>
                  <div className="w-10 h-10 rounded-xl bg-white/5 overflow-hidden flex-shrink-0">
                    <CachedImage src={tr.artworkUrl} alt={tr.title} className="w-full h-full object-cover" />
                  </div>
                  <div className="min-w-0 flex-1">
                    {currentTrackId === tr.id ? (
                      <MarqueeText
                        as="p"
                        text={tr.title}
                        active
                        className="font-semibold text-xs text-[#FA2D48]"
                      />
                    ) : (
                      <p className="truncate font-semibold text-xs text-white">
                        {tr.title}
                      </p>
                    )}
                    {currentTrackId === tr.id ? (
                      <MarqueeText
                        as="p"
                        text={tr.artist}
                        active
                        className="text-white/40 text-[11px]"
                      />
                    ) : (
                      <p className="truncate text-white/40 text-[11px]">
                        {tr.artist}
                      </p>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-2 pl-2 flex-shrink-0">
                  <span className="w-11 text-right text-white/35 text-[11px] font-mono tabular-nums shrink-0">
                    {Math.floor(tr.duration / 60)}:{(tr.duration % 60).toString().padStart(2, '0')}
                  </span>
                  <button
                    onClick={(e) => handleRemoveTrack(tr.id, e)}
                    className={cn(
                      'px-2.5 py-1 rounded-xl text-xs font-medium transition-colors flex items-center gap-1 active:scale-95',
                      confirmRemoveTrackId === tr.id
                        ? 'bg-[#FA2D48]/15 border border-[#FA2D48]/40 text-[#FA2D48]'
                        : 'text-white/40 hover:text-red-400 hover:bg-white/[0.06] border border-transparent'
                    )}
                    title={confirmRemoveTrackId === tr.id ? 'Tap again to remove' : 'Remove from playlist'}
                  >
                    <Trash2 size={13} />
                    {confirmRemoveTrackId === tr.id && <span className="text-[11px] font-semibold">Confirm</span>}
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
        </div>

        {/* Track Picker Modal */}
        {showTrackPicker && (
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`Add songs to ${selectedPlaylist.title}`}
            className="fixed inset-0 z-[250] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/75 backdrop-blur-md veena-fade-in"
          >
            <div className="absolute inset-0" onClick={() => setShowTrackPicker(false)} />
            <div className="relative z-10 w-full max-w-md max-h-[85vh] rounded-t-3xl sm:rounded-3xl veena-liquid-sheet veena-sheet-in flex flex-col p-5 space-y-4">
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
        {renderRenameModal()}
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

          <div className="short-land:hidden flex items-center">
            <button
              onClick={() => {
                hapticSelection();
                setShowImportModal(true);
              }}
              className="mr-2 min-h-[36px] px-3 py-1.5 rounded-full flex items-center text-xs font-semibold text-white/85 bg-white/[0.08] hover:bg-white/[0.14] border border-white/[0.14] transition-all active:scale-95"
              title="Import from Spotify or YouTube Music"
            >
              <Link2 size={13} className="mr-1.5" />
              <span>Import</span>
            </button>
            <button
              onClick={() => {
                hapticSelection();
                setShowCreateModal(true);
              }}
              className="min-h-[36px] px-3.5 py-1.5 rounded-full flex items-center text-xs font-semibold text-white bg-[#FA2D48] hover:bg-[#ff3b53] transition-all active:scale-95 shadow-sm"
            >
              <Plus size={14} className="mr-1.5" />
              <span>New Playlist</span>
            </button>
          </div>
        </div>

        {/* Tabs (Segmented Control) */}
        <div className="flex gap-1.5 p-1.5 short-land:p-1 short-land:w-[270px] bg-black/40 backdrop-blur-2xl rounded-2xl short-land:rounded-xl flex-shrink-0 border border-white/15 shadow-[0_8px_32px_rgba(0,0,0,0.5),inset_0_1px_1.5px_rgba(255,255,255,0.2)]">
          <button
            onClick={() => {
              hapticSelection();
              setActiveTab('playlists');
            }}
            className={cn(
              'flex-1 min-h-[36px] py-2 short-land:min-h-[32px] short-land:py-1 rounded-xl short-land:rounded-lg text-xs short-land:text-[11px] font-semibold transition-all whitespace-nowrap px-2',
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
              'flex-1 min-h-[36px] py-2 short-land:min-h-[32px] short-land:py-1 rounded-xl short-land:rounded-lg text-xs short-land:text-[11px] font-semibold transition-all flex items-center justify-center gap-1.5 whitespace-nowrap px-2',
              activeTab === 'downloads'
                ? 'bg-white/[0.18] backdrop-blur-xl border border-white/25 shadow-sm text-white font-bold'
                : 'text-white/60 hover:text-white border border-transparent'
            )}
          >
            <Download size={13} strokeWidth={1.5} />
            <span>Downloads ({offlineTracks.length})</span>
          </button>
        </div>

        <div className="hidden short-land:flex items-center flex-shrink-0">
          <button
            onClick={() => {
              hapticSelection();
              setShowImportModal(true);
            }}
            className="mr-1.5 px-2.5 py-1.5 rounded-full flex items-center text-xs font-semibold text-white/85 bg-white/[0.08] hover:bg-white/[0.14] border border-white/[0.14] transition-all active:scale-95"
          >
            <Link2 size={12} className="mr-1" />
            <span>Import</span>
          </button>
          <button
            onClick={() => {
              hapticSelection();
              setShowCreateModal(true);
            }}
            className="px-3 py-1.5 rounded-full flex items-center text-xs font-semibold text-white bg-[#FA2D48] hover:bg-[#ff3b53] transition-all active:scale-95 shadow-sm flex-shrink-0"
          >
            <Plus size={13} className="mr-1" />
            <span>New</span>
          </button>
        </div>
      </div>

      {/* Download progress banner */}
      {downloadProgress !== null && (
        <div className="bg-white/[0.06] rounded-xl p-3 space-y-1.5 border border-[#FA2D48]/30">
          <div className="flex items-center justify-between gap-2 text-xs text-[#FA2D48]">
            <span className="truncate min-w-0">Downloading offline...</span>
            <span className="font-mono whitespace-nowrap shrink-0">{downloadProgress}%</span>
          </div>
          <div className="w-full bg-white/10 h-1.5 rounded-full overflow-hidden">
            <div className="bg-[#FA2D48] h-full transition-all duration-300" style={{ width: `${downloadProgress}%` }} />
          </div>
        </div>
      )}

      {/* Content list (multi-column grid on foldables/tablets/desktop & short-landscape) */}
      <div ref={libraryScrollRef} className="flex-1 overflow-y-auto overflow-x-hidden overscroll-y-contain touch-pan-y space-y-2.5 md:space-y-0 md:grid md:grid-cols-2 lg:grid-cols-3 md:gap-3 md:auto-rows-max short-land:space-y-0 short-land:grid short-land:grid-cols-2 md:short-land:grid-cols-3 short-land:gap-2.5 short-land:auto-rows-max pb-[calc(10rem+env(safe-area-inset-bottom,0px))] short-land:pb-[calc(8.5rem+env(safe-area-inset-bottom,0px))] lg:pb-28">
        {activeTab === 'playlists' ? (
          <>
            {/* On This Device (Local Storage Hub Card) */}
            <div
              onClick={() => {
                hapticSelection();
                setShowLocalMusic(true);
              }}
              className="bg-[#121216]/90 border border-white/15 shadow-[0_8px_24px_rgba(0,0,0,0.45)] rounded-2xl p-3.5 flex items-center gap-3.5 cursor-pointer hover:border-white/30 transition-colors group active:scale-[0.99]"
            >
              <div className="w-12 h-12 rounded-xl bg-white/[0.08] border border-white/20 flex items-center justify-center flex-shrink-0">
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
                className="bg-[#121216]/90 border border-white/15 shadow-[0_8px_24px_rgba(0,0,0,0.45)] rounded-2xl p-3.5 flex items-center gap-3.5 cursor-pointer hover:border-white/30 transition-colors group active:scale-[0.99]"
              >
                <div className="w-12 h-12 rounded-xl bg-white/[0.08] border border-white/20 flex items-center justify-center flex-shrink-0">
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
                  className="veena-list-row bg-[#121216]/90 border border-white/15 shadow-[0_8px_24px_rgba(0,0,0,0.4)] rounded-2xl p-3 flex items-center gap-3.5 cursor-pointer hover:border-white/30 transition-colors group active:scale-[0.99]"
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
                      onClick={(e) => openRenameModal(pl, e)}
                      className="p-2 rounded-xl bg-white/[0.08] hover:bg-white/[0.15] border border-white/10 text-white/70 hover:text-white transition-all active:scale-95 shadow-sm"
                      aria-label="Rename playlist"
                      title="Rename playlist"
                    >
                      <Pencil size={13} />
                    </button>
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
                        'px-2.5 py-1.5 rounded-xl text-xs font-medium transition-colors flex items-center gap-1.5 active:scale-95',
                        confirmDeletePlId === pl.id
                          ? 'bg-[#FA2D48]/15 border border-[#FA2D48]/40 text-[#FA2D48]'
                          : 'bg-white/[0.08] hover:bg-white/[0.14] text-white/60 hover:text-red-400 border border-white/10'
                      )}
                      aria-label="Delete playlist"
                      title={confirmDeletePlId === pl.id ? 'Tap again to delete playlist' : 'Delete playlist'}
                    >
                      <Trash2 size={13} />
                      {confirmDeletePlId === pl.id && <span className="text-[11px] font-semibold">Confirm</span>}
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
              onClick={() => onPlayTrack(tr)}
              className="veena-list-row bg-[#121216]/90 border border-white/15 shadow-[0_8px_24px_rgba(0,0,0,0.4)] rounded-2xl p-3 flex items-center gap-3 cursor-pointer hover:border-white/30 transition-colors group"
            >
              <div className="w-10 h-10 rounded-xl bg-white/5 overflow-hidden flex-shrink-0">
                <CachedImage src={tr.artworkUrl} alt={tr.title} className="w-full h-full object-cover" />
              </div>
              <div className="flex-1 min-w-0">
                {currentTrackId === tr.id ? (
                  <MarqueeText
                    as="h3"
                    text={tr.title}
                    active
                    className="font-semibold text-sm text-[#FA2D48]"
                  />
                ) : (
                  <h3 className="truncate font-semibold text-sm text-white">
                    {tr.title}
                  </h3>
                )}
                {currentTrackId === tr.id ? (
                  <MarqueeText
                    as="p"
                    text={tr.artist}
                    active
                    className="text-white/40 text-xs"
                  />
                ) : (
                  <p className="truncate text-white/40 text-xs">
                    {tr.artist}
                  </p>
                )}
              </div>
              <div className="flex items-center gap-2">
                <span className="text-emerald-400 text-[10px] flex items-center gap-1 font-medium">
                  <CheckCircle2 size={11} /> Saved
                </span>
                <button
                  onClick={(e) => handleDeleteOfflineTrack(tr.id, e)}
                  className={cn(
                    'px-3 py-1.5 rounded-xl text-xs font-medium transition-colors flex items-center gap-1.5 active:scale-95',
                    confirmDeleteId === tr.id
                      ? 'bg-[#FA2D48]/15 border border-[#FA2D48]/40 text-[#FA2D48]'
                      : 'bg-white/[0.08] hover:bg-white/[0.14] text-white/75 hover:text-red-400 border border-white/15'
                  )}
                  aria-label="Delete from offline storage"
                  title={confirmDeleteId === tr.id ? 'Tap again to remove' : 'Remove song from downloads'}
                >
                  <Trash2 size={13} />
                  <span className="text-[11px] font-semibold">
                    {confirmDeleteId === tr.id ? 'Confirm' : 'Remove'}
                  </span>
                </button>
              </div>
            </div>
          ))
        )}
      </div>

      {/* Create Playlist Modal */}
      {showCreateModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Create New Playlist"
          className="fixed inset-0 z-[250] flex items-center justify-center p-4 bg-black/75 backdrop-blur-md veena-fade-in"
        >
          <div className="absolute inset-0" onClick={() => setShowCreateModal(false)} />
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleCreatePlaylist();
            }}
            className="relative z-10 veena-liquid-sheet veena-sheet-in rounded-3xl w-full max-w-sm p-5 space-y-4"
          >
            <h2 className="text-white font-bold text-sm">Create New Playlist</h2>
            <div className="space-y-3">
              <div className="space-y-1.5">
                <input
                  type="text"
                  placeholder="Playlist Title"
                  value={newTitle}
                  onChange={(e) => {
                    const v = e.target.value;
                    setNewTitle(v);
                    setCreateError(getPlaylistNameError(playlists, v));
                  }}
                  className="w-full bg-white/[0.08] rounded-xl px-3.5 py-2.5 text-sm text-white placeholder:text-white/30 outline-none border border-white/15 focus:border-[#FA2D48]"
                  autoFocus
                />
                {createError && <p className="text-xs text-rose-400 px-0.5">{createError}</p>}
              </div>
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
                type="button"
                onClick={() => {
                  setCreateError(null);
                  setShowCreateModal(false);
                }}
                className="flex-1 py-2.5 rounded-full bg-white/10 hover:bg-white/15 text-xs text-white/70 hover:text-white font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={!newTitle.trim() || Boolean(createError)}
                className="flex-1 py-2.5 rounded-full bg-[#FA2D48] hover:bg-[#ff3b53] disabled:opacity-40 text-white font-semibold text-xs shadow-md"
              >
                Create
              </button>
            </div>
          </form>
        </div>
      )}
      {renderRenameModal()}
      <ImportPlaylistModal
        isOpen={showImportModal}
        onClose={() => setShowImportModal(false)}
        onImported={() => { void loadData(); }}
      />
    </div>
  );
}
