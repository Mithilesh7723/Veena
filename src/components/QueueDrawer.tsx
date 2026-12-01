import React from 'react';
import { createPortal } from 'react-dom';
import {
  X, Trash2, Music2, BookmarkPlus, ChevronUp, ChevronDown,
  ListPlus, ListMusic, Play, Volume2, GripVertical, Heart
} from 'lucide-react';
import { cn } from '@/lib/utils';
import type { Track } from '@/types/music';
import { hapticLight, hapticSelection, hapticMedium } from '@/services/haptics';
import { toggleLikeTrack, getAllLikedTrackIds } from '@/services/offlineStorage';
import CachedImage from '@/components/ui/CachedImage';
import MusicalWaves from '@/components/ui/MusicalWaves';

interface QueueDrawerProps {
  queue: Track[];
  queueIndex: number;
  onSelectTrack: (index: number) => void;
  onRemoveTrack: (index: number) => void;
  onMoveTrack: (from: number, to: number) => void;
  onClearQueue: () => void;
  onSaveAsPlaylist: () => Promise<boolean> | boolean | void;
  onClose: () => void;
  isSavedPlaylist?: boolean;
  likedTrackIds?: Set<string>;
  onToggleLikeTrack?: (track: Track) => Promise<boolean> | boolean | void;
}

export default function QueueDrawer({
  queue,
  queueIndex,
  onSelectTrack,
  onRemoveTrack,
  onMoveTrack,
  onClearQueue,
  onSaveAsPlaylist,
  onClose,
  isSavedPlaylist = false,
  likedTrackIds,
  onToggleLikeTrack,
}: QueueDrawerProps) {
  const currentTrack = queue[queueIndex];

  // Auto-scroll active track into view when queueIndex changes
  React.useEffect(() => {
    const el = document.querySelector(`[data-queue-index="${queueIndex}"]`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [queueIndex]);

  // Apple-grade Hold-and-Drag Reordering State
  const [activeDragIndex, setActiveDragIndex] = React.useState<number | null>(null);
  const [hoverTargetIndex, setHoverTargetIndex] = React.useState<number | null>(null);
  const [dragOffsetY, setDragOffsetY] = React.useState<number>(0);
  const [isSaved, setIsSaved] = React.useState<boolean>(isSavedPlaylist);
  const [localLikedIds, setLocalLikedIds] = React.useState<Set<string>>(likedTrackIds || new Set());
  const [toastMessage, setToastMessage] = React.useState<{ text: string; type: 'saved' | 'removed' | 'liked' | 'unliked' } | null>(null);
  const toastTimeoutRef = React.useRef<NodeJS.Timeout | null>(null);

  const longPressTimerRef = React.useRef<NodeJS.Timeout | null>(null);
  const touchStartPosRef = React.useRef<{ x: number; y: number } | null>(null);
  const lastTouchYRef = React.useRef<number>(0);
  const isDraggingRef = React.useRef<boolean>(false);
  const isScrollingRef = React.useRef<boolean>(false);
  const activeDragIndexRef = React.useRef<number | null>(null);
  const hoverTargetIndexRef = React.useRef<number | null>(null);
  const itemHeightRef = React.useRef<number>(64);
  const scrollContainerRef = React.useRef<HTMLDivElement | null>(null);

  // Top Sheet pull-down dismissal
  const dragStartY = React.useRef<number | null>(null);
  const dragDeltaY = React.useRef<number>(0);
  const [dragOffset, setDragOffset] = React.useState(0);
  const isDraggingSheet = React.useRef<boolean>(false);

  const endDrag = () => {
    if (dragDeltaY.current > 45 || dragOffset > 45) {
      hapticLight();
      onClose();
    }
    dragStartY.current = null;
    dragDeltaY.current = 0;
    setDragOffset(0);
    isDraggingSheet.current = false;
  };

  // Pointer event handlers for top drag bar & header
  const handlePointerDown = (e: React.PointerEvent) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    dragStartY.current = e.clientY;
    dragDeltaY.current = 0;
    isDraggingSheet.current = true;
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (dragStartY.current === null || !isDraggingSheet.current) return;
    const delta = e.clientY - dragStartY.current;
    if (delta > 0) {
      dragDeltaY.current = delta;
      setDragOffset(delta);
    }
  };

  const handlePointerUp = (e: React.PointerEvent) => {
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch (_) {}
    endDrag();
  };

  // Sync liked tracks
  React.useEffect(() => {
    if (likedTrackIds) {
      setLocalLikedIds(likedTrackIds);
    } else {
      getAllLikedTrackIds().then(setLocalLikedIds);
    }
  }, [likedTrackIds]);

  const handleToggleLike = async (track: Track, e?: React.MouseEvent | React.TouchEvent) => {
    e?.stopPropagation();
    hapticSelection();
    const isCurrentlyLiked = localLikedIds.has(track.id);
    const nextSet = new Set(localLikedIds);
    if (isCurrentlyLiked) {
      nextSet.delete(track.id);
    } else {
      nextSet.add(track.id);
    }
    setLocalLikedIds(nextSet);

    if (onToggleLikeTrack) {
      await onToggleLikeTrack(track);
    } else {
      await toggleLikeTrack(track);
    }

    if (toastTimeoutRef.current) clearTimeout(toastTimeoutRef.current);
    setToastMessage({
      text: isCurrentlyLiked ? 'Removed from Liked Songs' : 'Saved to Liked Songs',
      type: isCurrentlyLiked ? 'unliked' : 'liked'
    });
    toastTimeoutRef.current = setTimeout(() => {
      setToastMessage(null);
    }, 2000);
  };

  const handleMoveUp = (idx: number) => {
    if (idx <= 0) return;
    hapticLight();
    onMoveTrack(idx, idx - 1);
  };

  const handleMoveDown = (idx: number) => {
    if (idx >= queue.length - 1) return;
    hapticLight();
    onMoveTrack(idx, idx + 1);
  };

  const handleSavePlaylist = async () => {
    hapticSelection();
    if (onSaveAsPlaylist) {
      const res = await onSaveAsPlaylist();
      const nextState = typeof res === 'boolean' ? res : !isSaved;
      setIsSaved(nextState);
      if (toastTimeoutRef.current) clearTimeout(toastTimeoutRef.current);
      setToastMessage({
        text: nextState ? 'Queue saved to Playlists' : 'Removed from Playlists',
        type: nextState ? 'saved' : 'removed',
      });
      toastTimeoutRef.current = setTimeout(() => {
        setToastMessage(null);
      }, 2400);
    }
  };

  // Hold-and-drag gesture handlers
  const startDragImmediate = React.useCallback((idx: number, clientX: number, clientY: number) => {
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    touchStartPosRef.current = { x: clientX, y: clientY };
    lastTouchYRef.current = clientY;
    isDraggingRef.current = true;
    isScrollingRef.current = false;
    activeDragIndexRef.current = idx;
    hoverTargetIndexRef.current = idx;
    setActiveDragIndex(idx);
    setHoverTargetIndex(idx);
    setDragOffsetY(0);

    if (scrollContainerRef.current) {
      const firstItem = scrollContainerRef.current.querySelector('[data-queue-index]');
      if (firstItem) {
        itemHeightRef.current = firstItem.getBoundingClientRect().height + 6;
      }
    }

    hapticMedium();
  }, []);

  const startHold = React.useCallback((idx: number, clientX: number, clientY: number) => {
    touchStartPosRef.current = { x: clientX, y: clientY };
    lastTouchYRef.current = clientY;
    isDraggingRef.current = false;
    isScrollingRef.current = false;
    activeDragIndexRef.current = idx;
    hoverTargetIndexRef.current = idx;

    if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);

    if (scrollContainerRef.current) {
      const firstItem = scrollContainerRef.current.querySelector('[data-queue-index]');
      if (firstItem) {
        itemHeightRef.current = firstItem.getBoundingClientRect().height + 6;
      }
    }

    longPressTimerRef.current = setTimeout(() => {
      isDraggingRef.current = true;
      isScrollingRef.current = false;
      setActiveDragIndex(idx);
      setHoverTargetIndex(idx);
      setDragOffsetY(0);
      hapticMedium();
    }, 150);
  }, []);

  const onWindowTouchMove = React.useCallback((e: TouchEvent) => {
    if (!touchStartPosRef.current) return;
    const touch = e.touches[0];
    const clientY = touch.clientY;
    const clientX = touch.clientX;
    const deltaY = clientY - touchStartPosRef.current.y;
    const deltaX = clientX - touchStartPosRef.current.x;

    if (isDraggingRef.current) {
      if (e.cancelable) e.preventDefault();
      setDragOffsetY(deltaY);

      if (scrollContainerRef.current) {
        const domItems = scrollContainerRef.current.querySelectorAll('[data-queue-index]');
        let matchedIdx: number | null = null;
        let minDistance = Infinity;

        for (let i = 0; i < domItems.length; i++) {
          const el = domItems[i] as HTMLElement;
          const idx = Number(el.dataset.queueIndex);
          // Skip the element currently being dragged so it never matches itself
          if (idx === activeDragIndexRef.current) continue;

          const rect = el.getBoundingClientRect();
          const centerY = rect.top + rect.height / 2;
          const dist = Math.abs(clientY - centerY);
          if (dist < minDistance) {
            minDistance = dist;
            matchedIdx = idx;
          }
        }

        if (domItems.length > 0) {
          const firstRect = domItems[0].getBoundingClientRect();
          const lastRect = domItems[domItems.length - 1].getBoundingClientRect();
          if (clientY < firstRect.top + 10) {
            matchedIdx = Number((domItems[0] as HTMLElement).dataset.queueIndex);
          } else if (clientY > lastRect.bottom - 10) {
            matchedIdx = Number((domItems[domItems.length - 1] as HTMLElement).dataset.queueIndex);
          }
        }

        if (matchedIdx !== null && matchedIdx !== hoverTargetIndexRef.current) {
          hoverTargetIndexRef.current = matchedIdx;
          setHoverTargetIndex(matchedIdx);
          hapticLight();
        }

        const containerRect = scrollContainerRef.current.getBoundingClientRect();
        if (clientY < containerRect.top + 60) {
          scrollContainerRef.current.scrollTop -= 10;
        } else if (clientY > containerRect.bottom - 60) {
          scrollContainerRef.current.scrollTop += 10;
        }
      }
    } else {
      const dist = Math.hypot(deltaX, deltaY);
      if (isScrollingRef.current) {
        if (scrollContainerRef.current) {
          const dy = clientY - lastTouchYRef.current;
          scrollContainerRef.current.scrollTop -= dy;
          lastTouchYRef.current = clientY;
        }
      } else if (dist > 36) {
        if (longPressTimerRef.current) {
          clearTimeout(longPressTimerRef.current);
          longPressTimerRef.current = null;
        }
        isScrollingRef.current = true;
        if (scrollContainerRef.current) {
          const dy = clientY - lastTouchYRef.current;
          scrollContainerRef.current.scrollTop -= dy;
          lastTouchYRef.current = clientY;
        }
      }
    }
  }, []);

  const onWindowTouchEnd = React.useCallback(() => {
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }

    if (isDraggingRef.current) {
      const from = activeDragIndexRef.current;
      const to = hoverTargetIndexRef.current;
      if (from !== null && to !== null && from !== to) {
        onMoveTrack(from, to);
        hapticLight();
      }
      isDraggingRef.current = false;
      activeDragIndexRef.current = null;
      hoverTargetIndexRef.current = null;
      setActiveDragIndex(null);
      setHoverTargetIndex(null);
      setDragOffsetY(0);
    } else if (!isScrollingRef.current && touchStartPosRef.current) {
      const idx = activeDragIndexRef.current;
      if (idx !== null) {
        hapticSelection();
        onSelectTrack(idx);
      }
    }

    touchStartPosRef.current = null;
    isScrollingRef.current = false;
  }, [onMoveTrack, onSelectTrack]);

  const onWindowPointerMove = React.useCallback((e: PointerEvent) => {
    if (e.pointerType !== 'mouse') return;
    if (!touchStartPosRef.current) return;
    const clientY = e.clientY;
    const clientX = e.clientX;
    const deltaY = clientY - touchStartPosRef.current.y;
    const deltaX = clientX - touchStartPosRef.current.x;

    if (isDraggingRef.current) {
      e.preventDefault();
      setDragOffsetY(deltaY);

      if (scrollContainerRef.current) {
        const domItems = scrollContainerRef.current.querySelectorAll('[data-queue-index]');
        let matchedIdx: number | null = null;
        let minDistance = Infinity;

        for (let i = 0; i < domItems.length; i++) {
          const el = domItems[i] as HTMLElement;
          const idx = Number(el.dataset.queueIndex);
          if (idx === activeDragIndexRef.current) continue;

          const rect = el.getBoundingClientRect();
          const centerY = rect.top + rect.height / 2;
          const dist = Math.abs(clientY - centerY);
          if (dist < minDistance) {
            minDistance = dist;
            matchedIdx = idx;
          }
        }
        if (matchedIdx !== null && matchedIdx !== hoverTargetIndexRef.current) {
          hoverTargetIndexRef.current = matchedIdx;
          setHoverTargetIndex(matchedIdx);
          hapticLight();
        }
      }
    } else {
      const dist = Math.hypot(deltaX, deltaY);
      if (dist > 25) {
        if (longPressTimerRef.current) {
          clearTimeout(longPressTimerRef.current);
          longPressTimerRef.current = null;
        }
      }
    }
  }, []);

  const onWindowPointerUp = React.useCallback((e: PointerEvent) => {
    if (e.pointerType !== 'mouse') return;
    onWindowTouchEnd();
  }, [onWindowTouchEnd]);

  React.useEffect(() => {
    window.addEventListener('touchmove', onWindowTouchMove, { passive: false });
    window.addEventListener('touchend', onWindowTouchEnd);
    window.addEventListener('touchcancel', onWindowTouchEnd);
    window.addEventListener('pointermove', onWindowPointerMove);
    window.addEventListener('pointerup', onWindowPointerUp);

    return () => {
      window.removeEventListener('touchmove', onWindowTouchMove);
      window.removeEventListener('touchend', onWindowTouchEnd);
      window.removeEventListener('touchcancel', onWindowTouchEnd);
      window.removeEventListener('pointermove', onWindowPointerMove);
      window.removeEventListener('pointerup', onWindowPointerUp);
      if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
    };
  }, [onWindowTouchMove, onWindowTouchEnd, onWindowPointerMove, onWindowPointerUp]);

  return (
    <div
      className="fixed inset-0 z-[220] flex items-end landscape:items-center sm:items-center justify-center p-0 landscape:p-3 sm:p-4 bg-black/80 backdrop-blur-md animate-in fade-in duration-200"
      role="dialog"
      aria-modal="true"
      aria-label="Playback Queue"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          transform: dragOffset > 0 ? `translateY(${dragOffset}px)` : undefined,
          transition: dragOffset === 0 ? 'transform 0.25s cubic-bezier(0.16, 1, 0.3, 1)' : 'none',
        }}
        className={cn(
          'relative z-10 w-full max-w-lg rounded-t-3xl landscape:rounded-3xl sm:rounded-3xl h-[82vh] landscape:h-[88vh] max-h-[720px]',
          'bg-[#0C0C10]/95 backdrop-blur-3xl border border-white/20',
          'shadow-[0_24px_80px_rgba(0,0,0,0.95),inset_0_1px_1.5px_rgba(255,255,255,0.3)]',
          'flex flex-col p-4 sm:p-5 overflow-hidden'
        )}
      >
        {/* Top specular highlight rim */}
        <div className="absolute top-0 left-8 right-8 h-[1px] bg-gradient-to-r from-transparent via-white/30 to-transparent pointer-events-none" />

        {/* Top Swipe Drag Indication Bar */}
        <div
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onClick={() => {
            hapticLight();
            onClose();
          }}
          className="flex flex-col items-center justify-center -mt-1 mb-2 pt-1 pb-3 cursor-grab active:cursor-grabbing select-none touch-none"
          title="Drag down or tap to close"
        >
          <div className="w-12 h-1.5 rounded-full bg-white/30 hover:bg-white/50 shadow-[0_1px_3px_rgba(0,0,0,0.5)] transition-colors pointer-events-none" />
        </div>

        {/* Floating Apple Dynamic Island Pill Toast (At Top of Screen via Portal) */}
        {typeof document !== 'undefined' && toastMessage && createPortal(
          <div className="fixed top-8 left-1/2 -translate-x-1/2 z-[9999] flex items-center gap-2.5 px-4 py-2 rounded-full bg-[#121218]/95 backdrop-blur-3xl border border-white/20 shadow-[0_16px_40px_rgba(0,0,0,0.9),inset_0_1px_1px_rgba(255,255,255,0.25)] animate-in fade-in slide-in-from-top-4 duration-250 pointer-events-none">
            {toastMessage.type === 'liked' ? (
              <div className="w-5 h-5 rounded-full bg-[#FA2D48]/20 border border-[#FA2D48]/30 flex items-center justify-center text-[#FA2D48]">
                <Heart size={11} fill="#FA2D48" />
              </div>
            ) : toastMessage.type === 'unliked' ? (
              <div className="w-5 h-5 rounded-full bg-white/10 flex items-center justify-center text-white/60">
                <Heart size={11} />
              </div>
            ) : toastMessage.type === 'saved' ? (
              <div className="w-5 h-5 rounded-full bg-amber-500/20 border border-amber-500/30 flex items-center justify-center text-amber-300">
                <ListPlus size={12} strokeWidth={2.2} />
              </div>
            ) : (
              <div className="w-5 h-5 rounded-full bg-white/10 flex items-center justify-center text-white/60">
                <Trash2 size={11} strokeWidth={2} />
              </div>
            )}
            <span className="text-xs font-medium text-white tracking-tight">
              {toastMessage.text}
            </span>
          </div>,
          document.body
        )}

        {/* Header */}
        <div
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          className="flex items-center justify-between pb-3 border-b border-white/[0.08] flex-shrink-0 touch-none select-none"
        >
          <div>
            <h2 className="text-white font-bold text-base tracking-tight">Playing Next</h2>
            <p className="text-white/40 text-xs font-medium">
              {queue.length} {queue.length === 1 ? 'track' : 'tracks'} queued
            </p>
          </div>

          <div className="flex items-center gap-2">
            {queue.length > 0 && (
              <>
                <button
                  onClick={handleSavePlaylist}
                  className={cn(
                    "p-2 rounded-full backdrop-blur-xl border active:scale-90 transition-all shadow-sm",
                    isSaved
                      ? "bg-amber-500/20 border-amber-500/40 text-amber-300 shadow-[0_0_12px_rgba(245,158,11,0.25)]"
                      : "bg-white/[0.08] border-white/10 text-white/70 active:text-white"
                  )}
                  aria-label={isSaved ? "Saved to Playlists (tap to remove)" : "Save queue as playlist"}
                  title={isSaved ? "Saved to Playlists (tap to remove)" : "Save as Playlist"}
                >
                  {isSaved ? <ListMusic size={16} strokeWidth={2.2} /> : <ListPlus size={16} strokeWidth={2.2} />}
                </button>
                <button
                  onClick={() => {
                    hapticLight();
                    onClearQueue();
                  }}
                  className="p-2 rounded-full bg-white/[0.08] backdrop-blur-xl border border-white/10 active:scale-90 text-white/70 active:text-[#FA2D48] transition-all shadow-sm"
                  aria-label="Clear queue"
                  title="Clear Queue"
                >
                  <Trash2 size={16} />
                </button>
              </>
            )}
            <button
              onClick={onClose}
              className="p-2 rounded-full bg-white/[0.08] backdrop-blur-xl border border-white/10 active:scale-90 text-white/70 active:text-white transition-all shadow-sm"
              aria-label="Close"
            >
              <X size={16} />
            </button>
          </div>
        </div>

        {/* Scrollable Queue Content */}
        <div ref={scrollContainerRef} className="flex-1 overflow-y-auto space-y-4 pt-3 pr-0.5 scrollbar-none">
          {/* NOW PLAYING SECTION */}
          {currentTrack && (
            <div className="space-y-1.5">
              <div className="flex items-center gap-1.5 px-1">
                <span className="text-[10px] font-mono font-bold tracking-widest text-[#FA2D48] uppercase">
                  Now Playing
                </span>
                <MusicalWaves isPlaying={true} size="xs" color="#FA2D48" barCount={3} />
              </div>
              <div className="flex items-center justify-between p-2.5 rounded-2xl bg-gradient-to-r from-[#FA2D48]/15 via-black/40 to-black/40 backdrop-blur-2xl border border-[#FA2D48]/30 shadow-[0_8px_30px_rgba(250,45,72,0.15),inset_0_1px_1.5px_rgba(255,255,255,0.25)]">
                <div className="flex items-center gap-3 min-w-0 flex-1">
                  <div className="relative w-12 h-12 rounded-xl overflow-hidden bg-white/5 flex-shrink-0 ring-1 ring-white/15 shadow-md">
                    <CachedImage
                      src={currentTrack.artworkUrl}
                      alt={currentTrack.title}
                      className="w-full h-full object-cover"
                    />
                    <div className="absolute inset-0 bg-black/40 backdrop-blur-[1px] flex items-center justify-center">
                      <MusicalWaves isPlaying={true} size="sm" color="#FA2D48" />
                    </div>
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-bold text-white truncate">
                      {currentTrack.title}
                    </p>
                    <p className="text-white/50 text-xs truncate mt-0.5 font-medium">
                      {currentTrack.artist}
                    </p>
                  </div>
                </div>

                {/* Favorite Heart Button for Now Playing */}
                <button
                  onClick={(e) => handleToggleLike(currentTrack, e)}
                  className={cn(
                    "p-2 rounded-xl backdrop-blur-xl border active:scale-90 transition-all flex-shrink-0 ml-2",
                    localLikedIds.has(currentTrack.id)
                      ? "bg-[#FA2D48]/20 border-[#FA2D48]/40 text-[#FA2D48] shadow-[0_0_12px_rgba(250,45,72,0.25)]"
                      : "bg-white/[0.08] border-white/10 text-white/50 hover:text-white"
                  )}
                  title={localLikedIds.has(currentTrack.id) ? "Remove from Liked Songs" : "Save to Liked Songs"}
                  aria-label={localLikedIds.has(currentTrack.id) ? "Remove from Liked Songs" : "Save to Liked Songs"}
                >
                  <Heart
                    size={16}
                    fill={localLikedIds.has(currentTrack.id) ? "#FA2D48" : "none"}
                    strokeWidth={2}
                  />
                </button>
              </div>
            </div>
          )}

          {/* UP NEXT SECTION */}
          <div className="space-y-1.5">
            <span className="text-[10px] font-mono font-bold tracking-widest text-white/40 uppercase px-1">
              Up Next
            </span>

            {queue.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-8 text-center gap-2">
                <Music2 size={28} className="text-white/20" />
                <p className="text-white/40 text-xs">No tracks in queue</p>
              </div>
            ) : (
              <div className="space-y-1.5 relative">
                {(() => {
                  const upNextTracks = queue
                    .map((track, originalIndex) => ({ track, originalIndex }));

                  const fromPos = upNextTracks.findIndex(t => t.originalIndex === activeDragIndex);
                  const toPos = upNextTracks.findIndex(t => t.originalIndex === hoverTargetIndex);

                  return upNextTracks.map(({ track, originalIndex: idx }, itemPos) => {
                    const isBeingDragged = idx === activeDragIndex;

                    let translateY = 0;
                    let hasTransition = false;

                    if (isBeingDragged) {
                      translateY = dragOffsetY;
                      hasTransition = false;
                    } else if (activeDragIndex !== null && hoverTargetIndex !== null && fromPos !== -1 && toPos !== -1) {
                      if (fromPos < toPos && itemPos > fromPos && itemPos <= toPos) {
                        translateY = -itemHeightRef.current;
                        hasTransition = true;
                      } else if (fromPos > toPos && itemPos >= toPos && itemPos < fromPos) {
                        translateY = itemHeightRef.current;
                        hasTransition = true;
                      } else {
                        translateY = 0;
                        hasTransition = true;
                      }
                    }

                    return (
                      <div
                        key={track.id}
                        data-queue-index={idx}
                        onTouchStart={(e) => {
                          if ((e.target as HTMLElement).closest('button')) return;
                          const touch = e.touches[0];
                          startHold(idx, touch.clientX, touch.clientY);
                        }}
                        onPointerDown={(e) => {
                          if (e.pointerType === 'mouse') {
                            if ((e.target as HTMLElement).closest('button')) return;
                            startHold(idx, e.clientX, e.clientY);
                          }
                        }}
                        style={{
                          touchAction: 'none',
                          transform: isBeingDragged
                            ? `translate3d(0, ${translateY}px, 0) scale(1.025)`
                            : `translate3d(0, ${translateY}px, 0)`,
                          zIndex: isBeingDragged ? 50 : 1,
                          transition: hasTransition
                            ? 'transform 0.22s cubic-bezier(0.32, 0.72, 0, 1)'
                            : isBeingDragged
                            ? 'none'
                            : 'transform 0.22s cubic-bezier(0.32, 0.72, 0, 1)',
                        }}
                        className={cn(
                          'flex items-center justify-between p-2.5 rounded-2xl select-none touch-none',
                          isBeingDragged
                            ? 'bg-white/[0.18] border border-white/40 shadow-[0_20px_50px_rgba(0,0,0,0.85),0_0_24px_rgba(250,45,72,0.3)] ring-1 ring-[#FA2D48]/40 relative'
                            : 'bg-black/40 backdrop-blur-2xl border border-white/10 hover:border-white/20 hover:bg-black/55 shadow-[0_4px_16px_rgba(0,0,0,0.3)]'
                        )}
                      >
                        {/* Track info (tap handled via pointer up) */}
                        <div className="flex-1 flex items-center gap-3 min-w-0 cursor-pointer py-0.5 pointer-events-none">
                          <div className="w-10 h-10 rounded-xl overflow-hidden bg-white/5 flex-shrink-0 ring-1 ring-white/15 shadow-sm">
                            <CachedImage
                              src={track.artworkUrl}
                              alt={track.title}
                              className="w-full h-full object-cover"
                            />
                          </div>
                          <div className="min-w-0 flex-1">
                            <p className="text-xs font-semibold truncate text-white">
                              {track.title}
                            </p>
                            <p className="text-white/45 text-[11px] truncate mt-0.5 font-medium">
                              {track.artist}
                            </p>
                          </div>
                        </div>

                        {/* Action Controls */}
                        <div className="flex items-center gap-0.5 ml-1 sm:ml-2 flex-shrink-0" onClick={(e) => e.stopPropagation()}>
                          {/* Heart / Favorite Button */}
                          <button
                            onClick={(e) => handleToggleLike(track, e)}
                            className={cn(
                              "p-1 sm:p-1.5 rounded-lg active:scale-90 transition-all",
                              localLikedIds.has(track.id)
                                ? "text-[#FA2D48]"
                                : "text-white/40 hover:text-white"
                            )}
                            title={localLikedIds.has(track.id) ? "Remove from Liked Songs" : "Save to Liked Songs"}
                            aria-label={localLikedIds.has(track.id) ? "Remove from Liked Songs" : "Save to Liked Songs"}
                          >
                            <Heart
                              size={15}
                              fill={localLikedIds.has(track.id) ? "#FA2D48" : "none"}
                              strokeWidth={2}
                              className={cn(
                                "transition-transform",
                                localLikedIds.has(track.id) ? "scale-105" : "scale-100"
                              )}
                            />
                          </button>

                          {/* Instant Reorder Drag Handle */}
                          <div
                            onTouchStart={(e) => {
                              e.stopPropagation();
                              const touch = e.touches[0];
                              startDragImmediate(idx, touch.clientX, touch.clientY);
                            }}
                            onPointerDown={(e) => {
                              if (e.pointerType === 'mouse') {
                                e.stopPropagation();
                                startDragImmediate(idx, e.clientX, e.clientY);
                              }
                            }}
                            className="p-1.5 rounded-lg text-white/40 hover:text-white active:text-[#FA2D48] active:bg-white/10 cursor-grab active:cursor-grabbing transition-all touch-none select-none"
                            title="Drag to reorder"
                            aria-label="Drag to reorder"
                          >
                            <GripVertical size={16} />
                          </div>

                          {/* Move Up Button */}
                          <button
                            onClick={() => handleMoveUp(idx)}
                            disabled={idx === 0}
                            className="p-1 sm:p-1.5 rounded-lg text-white/50 disabled:opacity-20 hover:text-white active:bg-white/10 active:scale-90 transition-all"
                            title="Move Up"
                            aria-label="Move Up"
                          >
                            <ChevronUp size={14} />
                          </button>

                          {/* Move Down Button */}
                          <button
                            onClick={() => handleMoveDown(idx)}
                            disabled={idx === queue.length - 1}
                            className="p-1 sm:p-1.5 rounded-lg text-white/50 disabled:opacity-20 hover:text-white active:bg-white/10 active:scale-90 transition-all"
                            title="Move Down"
                            aria-label="Move Down"
                          >
                            <ChevronDown size={14} />
                          </button>

                          {/* Remove Button */}
                          <button
                            onClick={() => {
                              hapticLight();
                              onRemoveTrack(idx);
                            }}
                            className="p-1 sm:p-1.5 rounded-lg text-white/50 hover:text-[#FA2D48] active:bg-white/10 active:scale-90 transition-all ml-0.5"
                            title="Remove from queue"
                            aria-label="Remove"
                          >
                            <X size={13} />
                          </button>
                        </div>
                      </div>
                    );
                  });
                })()}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
