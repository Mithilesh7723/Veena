import React, { useState, useEffect } from 'react';
import { X, Plus, Check, FolderPlus, Music } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { Playlist, Track } from '@/types/music';
import { getAllPlaylists, savePlaylist, addTracksToPlaylist, emitPlaylistsUpdated, getPlaylistNameError } from '@/services/offlineStorage';
import { hapticSelection, hapticSuccess } from '@/services/haptics';
import { CachedImage, VEENA_DEFAULT_ARTWORK } from './ui/CachedImage';

interface AddToPlaylistModalProps {
  track?: Track | null;
  collection?: { title: string; tracks: Track[]; artworkUrl?: string };
  onClose: () => void;
  onAdded?: (playlistTitle: string) => void;
}

export default function AddToPlaylistModal({ track, collection, onClose, onAdded }: AddToPlaylistModalProps) {
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  const [showCreate, setShowCreate] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [createError, setCreateError] = useState<string | null>(null);
  const [addedMap, setAddedMap] = useState<Record<string, boolean>>({});
  const [addError, setAddError] = useState<string | null>(null);
  const closeTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    getAllPlaylists().then((pls) => setPlaylists(pls.filter((p) => p.id !== 'pl_liked_songs')));
    return () => {
      if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
    };
  }, []);

  const tracks = collection?.tracks ?? (track ? [track] : []);
  if (!tracks.length) return null;
  const artwork = collection?.artworkUrl || tracks[0].artworkUrl;

  const handleAdd = async (pl: Playlist) => {
    if (addedMap[pl.id]) return;
    hapticSelection();
    setAddError(null);
    try {
      await addTracksToPlaylist(pl.id, tracks);
    } catch {
      setAddError('Could not add songs. Try again.');
      return;
    }
    emitPlaylistsUpdated();
    setAddedMap((prev) => ({ ...prev, [pl.id]: true }));
    hapticSuccess();
    if (onAdded) onAdded(pl.title);
    if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
    closeTimerRef.current = setTimeout(() => {
      onClose();
    }, 600);
  };

  const handleCreateAndAdd = async () => {
    if (!newTitle.trim()) return;
    const conflictErr = getPlaylistNameError(playlists, newTitle);
    if (conflictErr) {
      setCreateError(conflictErr);
      return;
    }
    try {
      hapticSelection();
      const newPl: Playlist = {
        id: 'pl_' + Date.now(),
        title: newTitle.trim().replace(/\s+/g, ' '),
        description: 'Custom Playlist',
        artworkUrl: artwork || VEENA_DEFAULT_ARTWORK,
        tracks,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };
      const saved = await savePlaylist(newPl);
      hapticSuccess();
      if (onAdded) onAdded(saved.title);
      onClose();
    } catch (err: any) {
      setCreateError(err?.message || 'A playlist with this name already exists');
    }
  };

  return (
    <div
      className="fixed inset-0 z-[250] flex items-end landscape:items-center sm:items-center justify-center p-0 landscape:p-3 sm:p-4 bg-black/80 backdrop-blur-md veena-fade-in"
      role="dialog"
      aria-modal="true"
      aria-label="Add to Playlist"
    >
      <div className="absolute inset-0" onClick={onClose} />

      <div
        className={cn(
          'relative z-10 w-full max-w-sm landscape:max-w-md rounded-t-3xl landscape:rounded-3xl sm:rounded-3xl',
          'veena-liquid-sheet veena-sheet-in',
          'flex flex-col p-5 space-y-4 max-h-[88vh] overflow-hidden'
        )}
      >
        <div className="absolute top-0 left-8 right-8 h-px bg-gradient-to-r from-transparent via-white/30 to-transparent pointer-events-none" />
        {/* Header */}
        <div className="flex items-center justify-between pb-1 flex-shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-[#FA2D48]/15 border border-[#FA2D48]/30 flex items-center justify-center text-[#FA2D48]">
              <FolderPlus size={16} />
            </div>
            <div className="truncate max-w-[200px]">
              <h3 className="text-white font-bold text-base tracking-tight truncate">Add to Playlist</h3>
              <p className="text-white/50 text-xs truncate">
                {collection ? `${collection.title} • ${tracks.length} songs` : `${track?.title} • ${track?.artist}`}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="w-7 h-7 rounded-full bg-white/10 active:scale-90 flex items-center justify-center text-white/50 active:text-white transition-all"
            aria-label="Close"
          >
            <X size={15} />
          </button>
        </div>

        {/* Create inline or list */}
        {!showCreate ? (
          <div className="space-y-3 overflow-y-auto flex-1 pr-1">
            <button
              onClick={() => setShowCreate(true)}
              className="w-full flex items-center gap-3 px-3.5 py-2.5 rounded-2xl bg-white/[0.08] backdrop-blur-xl hover:bg-white/[0.14] border border-white/20 text-xs font-semibold text-white shadow-[inset_0_1px_1px_rgba(255,255,255,0.25)] transition-all active:scale-95"
            >
              <div className="w-8 h-8 rounded-xl bg-[#FA2D48] text-white flex items-center justify-center">
                <Plus size={16} />
              </div>
              <span>New Playlist</span>
            </button>

            <div className="space-y-1.5">
              {addError && <p role="alert" className="text-xs text-[#FA2D48]">{addError}</p>}
              {playlists.map((pl) => {
                const ids = new Set(pl.tracks.map((song) => song.id));
                const isAlreadyIn = tracks.every((song) => ids.has(song.id)) || addedMap[pl.id];
                return (
                  <button
                    key={pl.id}
                    disabled={isAlreadyIn}
                    onClick={() => handleAdd(pl)}
                    className={cn(
                      'w-full flex items-center justify-between p-2.5 rounded-2xl transition-all text-left border',
                      isAlreadyIn
                        ? 'bg-white/[0.02] border-white/5 opacity-60 cursor-default'
                        : 'bg-white/[0.06] backdrop-blur-xl hover:bg-white/[0.1] border-white/15 active:scale-95 shadow-[inset_0_1px_1px_rgba(255,255,255,0.15)]'
                    )}
                  >
                    <div className="flex items-center gap-3 truncate">
                      <div className="w-10 h-10 rounded-xl bg-white/5 overflow-hidden flex-shrink-0">
                        <CachedImage src={pl.artworkUrl} alt={pl.title} className="w-full h-full object-cover" />
                      </div>
                      <div className="truncate">
                        <p className="text-white text-xs font-semibold truncate">{pl.title}</p>
                        <p className="text-white/40 text-[11px] truncate">{pl.tracks.length} songs</p>
                      </div>
                    </div>

                    <div className="flex-shrink-0 pl-2">
                      {isAlreadyIn ? (
                        <div className={cn('flex items-center gap-1 text-[11px] font-semibold', collection ? 'text-[#FA2D48]' : 'text-emerald-400')}>
                          {collection ? <Plus size={14} /> : <Check size={14} />}
                          <span>Added</span>
                        </div>
                      ) : (
                        <div className="w-7 h-7 rounded-full bg-white/10 flex items-center justify-center text-white/70">
                          <Plus size={14} />
                        </div>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        ) : (
          <div className="space-y-3 pt-2">
            <div className="space-y-1.5">
              <input
                type="text"
                placeholder="Playlist name"
                value={newTitle}
                onChange={(e) => {
                  const v = e.target.value;
                  setNewTitle(v);
                  setCreateError(getPlaylistNameError(playlists, v));
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && newTitle.trim() && !createError) {
                    e.preventDefault();
                    void handleCreateAndAdd();
                  }
                }}
                className="w-full bg-white/[0.08] rounded-xl px-3.5 py-2.5 text-sm text-white placeholder:text-white/30 outline-none border border-white/15 focus:border-[#FA2D48]"
                autoFocus
              />
              {createError && <p className="text-xs text-rose-400 px-0.5">{createError}</p>}
            </div>
            <div className="flex gap-2">
              <button
                onClick={() => {
                  setCreateError(null);
                  setShowCreate(false);
                }}
                className="flex-1 py-2 rounded-xl bg-white/10 text-white/70 hover:text-white text-xs font-semibold"
              >
                Back
              </button>
              <button
                disabled={!newTitle.trim() || Boolean(createError)}
                onClick={() => { void handleCreateAndAdd(); }}
                className={cn(
                  'flex-1 py-2 rounded-xl text-xs font-semibold text-white transition-all',
                  newTitle.trim() && !createError ? 'bg-[#FA2D48] hover:bg-[#ff3b53]' : 'bg-white/10 opacity-40'
                )}
              >
                Create & Add
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
