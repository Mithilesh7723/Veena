import React, { useState, useEffect, useRef } from 'react';
import { X, Link2, Loader2, CheckCircle2, Music, ArrowRight } from 'lucide-react';
import type { AudioQuality } from '@/types/music';
import {
  fetchExternalPlaylistMeta,
  importExternalPlaylist,
  type ImportedPlaylistMeta,
  type ImportProgress,
} from '@/services/playlistImport';
import { registerBackHandler } from '@/services/backHandler';
import { getAllPlaylists, getPlaylistNameError } from '@/services/offlineStorage';
import { hapticMedium, hapticSelection, hapticSuccess } from '@/services/haptics';
import { CachedImage } from './ui/CachedImage';

interface ImportPlaylistModalProps {
  isOpen: boolean;
  quality?: AudioQuality;
  onClose: () => void;
  onImported: () => void;
}

export default function ImportPlaylistModal({
  isOpen,
  quality = 'lossless',
  onClose,
  onImported,
}: ImportPlaylistModalProps) {
  const [urlInput, setUrlInput] = useState('');
  const [step, setStep] = useState<'input' | 'fetching' | 'review' | 'importing' | 'done'>('input');
  const [meta, setMeta] = useState<ImportedPlaylistMeta | null>(null);
  const [customTitle, setCustomTitle] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<ImportProgress>({ processed: 0, matched: 0, total: 0, currentTitle: '' });
  const [existingPlaylists, setExistingPlaylists] = useState<import('@/types/music').Playlist[]>([]);
  const onCloseRef = useRef(onClose);
  const stepRef = useRef(step);
  onCloseRef.current = onClose;
  stepRef.current = step;

  useEffect(() => {
    if (!isOpen) return;
    setStep('input');
    setUrlInput('');
    setMeta(null);
    setCustomTitle('');
    setError(null);
    return registerBackHandler(() => {
      if (stepRef.current === 'importing') return true;
      onCloseRef.current();
      return true;
    }, 260);
  }, [isOpen]);

  if (!isOpen) return null;

  const handleFetch = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!urlInput.trim()) return;
    hapticSelection();
    setError(null);
    setStep('fetching');
    try {
      const data = await fetchExternalPlaylistMeta(urlInput);
      if (!data.tracks?.length) {
        throw new Error('No readable tracks found in this playlist link');
      }
      const existing = await getAllPlaylists();
      setExistingPlaylists(existing);
      setMeta(data);
      setCustomTitle(data.title);
      setError(getPlaylistNameError(existing, data.title));
      setStep('review');
    } catch (err: any) {
      setError(err?.message || 'Unable to load playlist link');
      setStep('input');
    }
  };

  const handleImport = async () => {
    if (!meta) return;
    const latest = await getAllPlaylists();
    setExistingPlaylists(latest);
    const conflictErr = getPlaylistNameError(latest, customTitle);
    if (conflictErr) {
      setError(conflictErr);
      return;
    }
    hapticMedium();
    setError(null);
    setStep('importing');
    setProgress({ processed: 0, matched: 0, total: Math.min(meta.tracks.length, 60), currentTitle: meta.tracks[0]?.title || '' });
    try {
      const saved = await importExternalPlaylist(meta, customTitle, quality, setProgress);
      hapticSuccess();
      setProgress((prev) => ({
        ...prev,
        processed: prev.total || prev.processed,
        matched: saved.tracks.length,
      }));
      await new Promise((r) => setTimeout(r, 340));
      setStep('done');
      onImported();
    } catch (err: any) {
      setError(err?.message || 'Import failed');
      setStep('review');
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Import Playlist"
      className="fixed inset-0 z-[265] flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm veena-fade-in select-none"
      onClick={() => step !== 'importing' && onClose()}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="relative w-full max-w-sm rounded-[26px] border border-white/[0.16] p-5 space-y-4 shadow-[0_24px_64px_rgba(0,0,0,0.8),inset_0_1px_0_rgba(255,255,255,0.2)] veena-sheet-in"
        style={{
          background: 'rgba(18, 18, 24, 0.72)',
          backdropFilter: 'blur(28px) saturate(180%)',
          WebkitBackdropFilter: 'blur(28px) saturate(180%)',
        }}
      >
        {/* Header */}
        <div className="flex items-center justify-between">
          <div className="flex items-center">
            <Link2 size={15} className="mr-2 text-[#FA2D48]" />
            <h2 className="text-white font-bold text-sm tracking-tight">Import Playlist</h2>
          </div>
          {step !== 'importing' && (
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-full bg-white/[0.08] hover:bg-white/[0.15] text-white/60 hover:text-white transition-colors"
              aria-label="Close import modal"
            >
              <X size={14} />
            </button>
          )}
        </div>

        {(step === 'input' || step === 'fetching') && (
          <form onSubmit={handleFetch} className="space-y-3">
            <p className="text-xs text-white/55 leading-relaxed">
              Paste a public <span className="text-white/85 font-medium">Spotify</span>,{' '}
              <span className="text-white/85 font-medium">YouTube Music</span>, or{' '}
              <span className="text-white/85 font-medium">YouTube</span> playlist link. Veena matches songs automatically in studio quality.
            </p>
            <input
              type="url"
              placeholder="https://open.spotify.com/playlist/..."
              value={urlInput}
              onChange={(e) => setUrlInput(e.target.value)}
              disabled={step === 'fetching'}
              className="w-full bg-white/[0.08] rounded-xl px-3.5 py-2.5 text-sm text-white placeholder:text-white/30 outline-none border border-white/15 focus:border-[#FA2D48]"
              autoFocus
            />
            {error && (
              <p className="text-xs text-rose-400">{error}</p>
            )}
            <button
              type="submit"
              disabled={!urlInput.trim() || step === 'fetching'}
              className="w-full py-2.5 rounded-full bg-[#FA2D48] hover:bg-[#ff3b53] disabled:opacity-45 text-white font-semibold text-xs flex items-center justify-center shadow-md active:scale-[0.98] transition-all"
            >
              {step === 'fetching' ? (
                <>
                  <Loader2 size={14} className="animate-spin mr-1.5" />
                  <span>Reading Playlist...</span>
                </>
              ) : (
                <>
                  <span className="mr-1.5">Fetch Tracks</span>
                  <ArrowRight size={14} />
                </>
              )}
            </button>
          </form>
        )}

        {step === 'review' && meta && (
          <div className="space-y-3.5">
            <div className="flex items-center p-2.5 rounded-2xl bg-white/[0.06] border border-white/10">
              <div className="w-12 h-12 rounded-xl overflow-hidden bg-black/40 flex-shrink-0 mr-3 flex items-center justify-center">
                {meta.artworkUrl ? (
                  <CachedImage src={meta.artworkUrl} alt={meta.title} className="w-full h-full object-cover" />
                ) : (
                  <Music size={18} className="text-white/40" />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-[10px] font-bold uppercase tracking-wider text-[#FA2D48]">
                  {meta.source === 'spotify' ? 'Spotify Playlist' : 'YouTube Music'} · {Math.min(meta.tracks.length, 60)} songs
                </p>
                <p className="text-white font-semibold text-sm truncate">{meta.title}</p>
              </div>
            </div>

            <div className="space-y-1">
              <label className="text-[10px] font-semibold uppercase tracking-wider text-white/45">
                Playlist Name
              </label>
              <input
                type="text"
                value={customTitle}
                onChange={(e) => {
                  const v = e.target.value;
                  setCustomTitle(v);
                  setError(getPlaylistNameError(existingPlaylists, v));
                }}
                placeholder="Playlist Name"
                className="w-full bg-white/[0.08] rounded-xl px-3.5 py-2 text-sm text-white outline-none border border-white/15 focus:border-[#FA2D48]"
              />
            </div>

            {error && <p className="text-xs text-rose-400">{error}</p>}

            <div className="flex pt-1">
              <button
                type="button"
                onClick={() => setStep('input')}
                className="flex-1 mr-2 py-2.5 rounded-full bg-white/10 hover:bg-white/15 text-xs text-white/75 font-semibold"
              >
                Back
              </button>
              <button
                type="button"
                onClick={handleImport}
                disabled={!customTitle.trim() || Boolean(error)}
                className="flex-1 py-2.5 rounded-full bg-[#FA2D48] hover:bg-[#ff3b53] disabled:opacity-45 text-white text-xs font-semibold shadow-md"
              >
                Import {Math.min(meta.tracks.length, 60)} Songs
              </button>
            </div>
          </div>
        )}

        {step === 'importing' && (
          <div className="space-y-3 py-2">
            <div className="flex items-center justify-between text-xs">
              <span className="text-white/75 truncate pr-2">
                Matching {progress.currentTitle || 'tracks'}...
              </span>
              <span className="text-[#E6C76A] font-mono tabular-nums flex-shrink-0">
                {progress.processed}/{progress.total}
              </span>
            </div>
            <div className="w-full h-1.5 rounded-full bg-white/15 overflow-hidden">
              <div
                className="h-full bg-gradient-to-r from-[#FA2D48] to-[#E6C76A] transition-all duration-200"
                style={{ width: `${progress.total > 0 ? Math.round((progress.processed / progress.total) * 100) : 0}%` }}
              />
            </div>
            <p className="text-[11px] text-white/45 text-center">
              Matched {progress.matched} songs in studio quality
            </p>
          </div>
        )}

        {step === 'done' && (
          <div className="pt-2 pb-1 flex flex-col items-center justify-center space-y-3 text-center veena-fade-in">
            <div className="w-11 h-11 rounded-full bg-emerald-500/15 border border-emerald-400/30 flex items-center justify-center">
              <CheckCircle2 size={22} className="text-emerald-400" />
            </div>
            <div className="space-y-1">
              <p className="text-white font-semibold text-sm">Playlist Imported</p>
              <p className="text-white/55 text-xs">
                {customTitle.trim() || meta?.title} · {progress.matched} songs saved to Library
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="w-full py-2.5 rounded-full bg-white text-black hover:bg-white/90 text-xs font-bold transition-all active:scale-[0.98]"
            >
              Done
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
