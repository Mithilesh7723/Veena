import React from 'react';
import { createPortal } from 'react-dom';
import {
  X, Trash2, Music2, ChevronUp, ChevronDown,
  ListPlus, ListMusic, GripVertical, Heart, Radio, History,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import type { Track } from '@/types/music';
import { hapticLight, hapticSelection, hapticMedium } from '@/services/haptics';
import { toggleLikeTrack, getAllLikedTrackIds } from '@/services/offlineStorage';
import CachedImage from '@/components/ui/CachedImage';
import MusicalWaves from '@/components/ui/MusicalWaves';
import MarqueeText from '@/components/ui/MarqueeText';

interface QueueDrawerProps {
  queue: Track[];
  queueIndex: number;
  isPlaying?: boolean;
  onSelectTrack: (index: number) => void;
  onRemoveTrack: (index: number) => void;
  onMoveTrack: (from: number, to: number) => void;
  onClearQueue: () => void;
  onSaveAsPlaylist: () => Promise<boolean> | boolean | void;
  onClose: () => void;
  isSavedPlaylist?: boolean;
  likedTrackIds?: Set<string>;
  onToggleLikeTrack?: (track: Track) => Promise<boolean> | boolean | void;
  autoplayRadio?: boolean;
  autoplayLoading?: boolean;
  onToggleAutoplayRadio?: () => void;
}

export default function QueueDrawer({
  queue,
  queueIndex,
  isPlaying = true,
  onSelectTrack,
  onRemoveTrack,
  onMoveTrack,
  onClearQueue,
  onSaveAsPlaylist,
  onClose,
  isSavedPlaylist = false,
  likedTrackIds,
  onToggleLikeTrack,
  autoplayRadio = true,
  autoplayLoading = false,
  onToggleAutoplayRadio,
}: QueueDrawerProps) {
  const scrollContainerRef = React.useRef<HTMLDivElement | null>(null);
  const backdropRef = React.useRef<HTMLDivElement | null>(null);
  const sheetRef = React.useRef<HTMLDivElement | null>(null);
  const itemHeightRef = React.useRef<number>(64);
  const didInitialScrollRef = React.useRef(false);
  const closeTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const [openedViaGesture] = React.useState<boolean>(() =>
    typeof window !== 'undefined' && Boolean((window as any).__veenaQueueGestureActive)
  );

  // Smooth drag-handle reorder state (attached ONLY to Grip handles so list scrolling stays 120Hz native)
  const [activeDragIndex, setActiveDragIndex] = React.useState<number | null>(null);
  const [hoverTargetIndex, setHoverTargetIndex] = React.useState<number | null>(null);
  const [dragOffsetY, setDragOffsetY] = React.useState<number>(0);

  const isDraggingRef = React.useRef<boolean>(false);
  const touchStartYRef = React.useRef<number>(0);
  const lastClientYRef = React.useRef<number>(0);
  const scrollStartTopRef = React.useRef<number>(0);
  const initialMaxScrollRef = React.useRef<number>(0);
  const firstVisibleIndex = Math.max(0, queueIndex - 30);
  const dragRowsRef = React.useRef<{ center: number; bottom: number }[]>([]);
  const dragQueueRef = React.useRef<{ tracks: Track[]; currentIndex: number } | null>(null);
  const autoScrollRafRef = React.useRef<number | null>(null);
  const activeDragIndexRef = React.useRef<number | null>(null);
  const hoverTargetIndexRef = React.useRef<number | null>(null);

  const [isSaved, setIsSaved] = React.useState<boolean>(isSavedPlaylist);
  const [localLikedIds, setLocalLikedIds] = React.useState<Set<string>>(likedTrackIds || new Set());
  const [toastMessage, setToastMessage] = React.useState<{
    text: string;
    type: 'saved' | 'removed' | 'liked' | 'unliked';
  } | null>(null);
  const toastTimeoutRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  // Top Sheet pull-down dismissal driven directly via GPU transform (0 React re-renders while swiping)
  const dragStartY = React.useRef<number | null>(null);
  const dragDeltaY = React.useRef<number>(0);
  const isDraggingSheet = React.useRef<boolean>(false);

  // Snap to active track cleanly on initial mount (no competing smooth scroll), smooth-scroll only on subsequent track changes
  React.useLayoutEffect(() => {
    const container = scrollContainerRef.current;
    if (!container) return;
    const el = container.querySelector(`[data-queue-index="${queueIndex}"]`) as HTMLElement | null;
    if (!el) return;
    const targetTop = Math.max(0, container.scrollTop + el.getBoundingClientRect().top - container.getBoundingClientRect().top - (container.clientHeight - el.offsetHeight) / 2);
    if (!didInitialScrollRef.current) {
      didInitialScrollRef.current = true;
      container.scrollTop = targetTop;
    } else {
      container.scrollTo({ top: targetTop, behavior: 'smooth' });
    }
  }, [queueIndex]);

  React.useEffect(() => {
    if (likedTrackIds) {
      setLocalLikedIds(likedTrackIds);
    } else {
      getAllLikedTrackIds().then(setLocalLikedIds);
    }
    return () => {
      if (toastTimeoutRef.current) clearTimeout(toastTimeoutRef.current);
      if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
    };
  }, [likedTrackIds]);

  // Interactive finger-following pull-up gesture synchronization from FullscreenPlayer
  React.useLayoutEffect(() => {
    const initialGesture = typeof window !== 'undefined' ? (window as any).__veenaQueueGestureActive : null;
    const sheet = sheetRef.current;
    const backdrop = backdropRef.current;
    if (initialGesture && sheet) {
      const sheetH = sheet.offsetHeight || Math.min(window.innerHeight * 0.82, 740);
      const startY = Math.max(0, sheetH - (initialGesture.startUpPx || 16));
      sheet.style.transition = 'none';
      sheet.style.transform = `translate3d(0, ${startY}px, 0)`;
      if (backdrop) {
        backdrop.style.transition = 'none';
        backdrop.style.backgroundColor = `rgba(0, 0, 0, ${Math.min(0.75, 0.15 + (1 - startY / Math.max(1, sheetH)) * 0.6)})`;
      }
    }

    const onGestureMove = (ev: Event) => {
      const detail = (ev as CustomEvent<{ upPx: number }>).detail;
      const sh = sheetRef.current;
      const bd = backdropRef.current;
      if (!sh || !detail) return;
      const sheetH = sh.offsetHeight || Math.min(window.innerHeight * 0.82, 740);
      const y = Math.max(0, sheetH - detail.upPx);
      sh.style.transition = 'none';
      sh.style.transform = `translate3d(0, ${y}px, 0)`;
      if (bd) {
        bd.style.transition = 'none';
        bd.style.backgroundColor = `rgba(0, 0, 0, ${Math.min(0.75, 0.15 + (1 - y / Math.max(1, sheetH)) * 0.6)})`;
      }
    };

    const onGestureEnd = (ev: Event) => {
      const detail = (ev as CustomEvent<{ upPx: number; velocityY: number; cancelled?: boolean }>).detail;
      const sh = sheetRef.current;
      const bd = backdropRef.current;
      if (!sh || !detail) return;
      const shouldOpen = !detail.cancelled && (detail.upPx > 55 || detail.velocityY > 0.35);
      if (shouldOpen) {
        hapticLight();
        sh.style.transition = 'transform 0.24s cubic-bezier(0.22, 1, 0.36, 1)';
        sh.style.transform = 'translate3d(0, 0, 0)';
        if (bd) {
          bd.style.transition = 'background-color 0.22s ease-out';
          bd.style.backgroundColor = 'rgba(0, 0, 0, 0.75)';
        }
      } else {
        sh.style.transition = 'transform 0.18s cubic-bezier(0.22, 1, 0.36, 1)';
        sh.style.transform = 'translate3d(0, 100%, 0)';
        if (bd) {
          bd.style.transition = 'background-color 0.18s ease-out';
          bd.style.backgroundColor = 'rgba(0, 0, 0, 0)';
        }
        if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
        closeTimerRef.current = setTimeout(() => {
          closeTimerRef.current = null;
          onClose();
        }, 180);
      }
    };

    window.addEventListener('veena:queue_gesture_move', onGestureMove);
    window.addEventListener('veena:queue_gesture_end', onGestureEnd);
    return () => {
      window.removeEventListener('veena:queue_gesture_move', onGestureMove);
      window.removeEventListener('veena:queue_gesture_end', onGestureEnd);
    };
  }, [onClose]);

  const endDrag = () => {
    const shouldClose = dragDeltaY.current > 52;
    dragStartY.current = null;
    dragDeltaY.current = 0;
    isDraggingSheet.current = false;
    const sheet = sheetRef.current;
    const bd = backdropRef.current;
    if (sheet && !shouldClose) {
      sheet.style.transition = 'transform 0.22s cubic-bezier(0.16, 1, 0.3, 1)';
      sheet.style.transform = '';
      if (bd) {
        bd.style.transition = 'background-color 0.22s ease-out';
        bd.style.backgroundColor = 'rgba(0, 0, 0, 0.75)';
      }
    }
    if (shouldClose) {
      hapticLight();
      if (sheet) {
        sheet.style.transition = 'transform 0.17s cubic-bezier(0.22, 1, 0.36, 1)';
        sheet.style.transform = 'translate3d(0, 100%, 0)';
        if (bd) {
          bd.style.transition = 'background-color 0.17s ease-out';
          bd.style.backgroundColor = 'rgba(0, 0, 0, 0)';
        }
        if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
        closeTimerRef.current = setTimeout(() => {
          closeTimerRef.current = null;
          onClose();
        }, 170);
      } else {
        onClose();
      }
    }
  };

  const handleSheetPointerDown = (e: React.PointerEvent) => {
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch (_) {}
    dragStartY.current = e.clientY;
    dragDeltaY.current = 0;
    isDraggingSheet.current = true;
    if (sheetRef.current) {
      sheetRef.current.style.transition = 'none';
    }
  };

  const handleSheetPointerMove = (e: React.PointerEvent) => {
    if (dragStartY.current === null || !isDraggingSheet.current) return;
    const delta = e.clientY - dragStartY.current;
    if (delta > 0) {
      dragDeltaY.current = delta;
      if (sheetRef.current) {
        sheetRef.current.style.transform = `translate3d(0, ${delta}px, 0)`;
      }
    }
  };

  const handleSheetPointerUp = (e: React.PointerEvent) => {
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch (_) {}
    endDrag();
  };

  const handleToggleLike = async (track: Track, e?: React.MouseEvent) => {
    e?.stopPropagation();
    hapticSelection();
    const isCurrentlyLiked = localLikedIds.has(track.id);
    const nextSet = new Set(localLikedIds);
    if (isCurrentlyLiked) nextSet.delete(track.id);
    else nextSet.add(track.id);
    setLocalLikedIds(nextSet);

    if (onToggleLikeTrack) {
      await onToggleLikeTrack(track);
    } else {
      await toggleLikeTrack(track);
    }

    if (toastTimeoutRef.current) clearTimeout(toastTimeoutRef.current);
    setToastMessage({
      text: isCurrentlyLiked ? 'Removed from Liked Songs' : 'Saved to Liked Songs',
      type: isCurrentlyLiked ? 'unliked' : 'liked',
    });
    toastTimeoutRef.current = setTimeout(() => setToastMessage(null), 2000);
  };

  const handleSavePlaylist = async () => {
    hapticSelection();
    if (!onSaveAsPlaylist) return;
    const res = await onSaveAsPlaylist();
    const nextState = typeof res === 'boolean' ? res : !isSaved;
    setIsSaved(nextState);
    if (toastTimeoutRef.current) clearTimeout(toastTimeoutRef.current);
    setToastMessage({
      text: nextState ? 'Queue saved to Playlists' : 'Removed from Playlists',
      type: nextState ? 'saved' : 'removed',
    });
    toastTimeoutRef.current = setTimeout(() => setToastMessage(null), 2400);
  };

  const startGripDrag = React.useCallback((idx: number, clientY: number) => {
    const container = scrollContainerRef.current;
    if (!container || isDraggingRef.current) return;
    const rows = [...container.querySelectorAll<HTMLElement>('[data-queue-index]')];
    if (rows.length !== queue.length - firstVisibleIndex) return;
    dragRowsRef.current = rows.map(row => {
      const rect = row.getBoundingClientRect();
      return { center: rect.top + rect.height / 2, bottom: rect.bottom };
    });
    dragQueueRef.current = { tracks: queue, currentIndex: queueIndex };
    itemHeightRef.current = rows[idx - firstVisibleIndex].offsetHeight + 6;
    touchStartYRef.current = clientY;
    lastClientYRef.current = clientY;
    scrollStartTopRef.current = container.scrollTop;
    initialMaxScrollRef.current = Math.max(0, container.scrollHeight - container.clientHeight);
    isDraggingRef.current = true;
    activeDragIndexRef.current = idx;
    hoverTargetIndexRef.current = idx;
    setActiveDragIndex(idx);
    setHoverTargetIndex(idx);
    setDragOffsetY(0);

    hapticMedium();
  }, [queue, queueIndex, firstVisibleIndex]);

  const updateGripDrag = React.useCallback((clientY: number) => {
    if (!isDraggingRef.current) return;
    lastClientYRef.current = clientY;
    const from = activeDragIndexRef.current;
    if (from === null) return;

    const currentScrollTop = scrollContainerRef.current?.scrollTop || 0;
    const scrollDelta = currentScrollTop - scrollStartTopRef.current;
    const rows = dragRowsRef.current;
    const currentIndex = dragQueueRef.current?.currentIndex ?? queueIndex;
    const offset = firstVisibleIndex;
    const minBound = from > currentIndex ? currentIndex + 1 : offset;
    const source = rows[from - offset].center;
    const position = Math.max(rows[minBound - offset].center - 12,
      Math.min(rows[rows.length - 1].bottom, source + clientY - touchStartYRef.current + scrollDelta));
    setDragOffsetY(position - source);

    let matchedIdx = from;
    while (matchedIdx > minBound && position <= rows[matchedIdx - offset - 1].center) matchedIdx--;
    while (matchedIdx < offset + rows.length - 1) {
      const nextIndex = matchedIdx + 1;
      const target = nextIndex === currentIndex ? rows[nextIndex - offset].bottom : rows[nextIndex - offset].center;
      if (position < target) break;
      matchedIdx = nextIndex;
    }

    if (matchedIdx !== hoverTargetIndexRef.current) {
      hoverTargetIndexRef.current = matchedIdx;
      setHoverTargetIndex(matchedIdx);
      hapticLight();
    }
  }, [queueIndex, firstVisibleIndex]);

  const finishGripDrag = (commit: boolean) => {
    if (autoScrollRafRef.current !== null) {
      cancelAnimationFrame(autoScrollRafRef.current);
      autoScrollRafRef.current = null;
    }
    if (!isDraggingRef.current) return;
    const from = activeDragIndexRef.current;
    const to = hoverTargetIndexRef.current;
    const snapshot = dragQueueRef.current;
    if (commit && snapshot?.currentIndex === queueIndex && from !== null && to !== null && from !== to &&
        snapshot.tracks[from] === queue[from] && snapshot.tracks[to] === queue[to]) {
      onMoveTrack(from, to);
      hapticLight();
    }
    isDraggingRef.current = false;
    activeDragIndexRef.current = null;
    hoverTargetIndexRef.current = null;
    dragQueueRef.current = null;
    setActiveDragIndex(null);
    setHoverTargetIndex(null);
    setDragOffsetY(0);
  };

  React.useEffect(() => {
    if (activeDragIndex === null) return;

    const autoScrollTick = () => {
      if (!isDraggingRef.current) return;
      const container = scrollContainerRef.current;
      if (container) {
        const rect = container.getBoundingClientRect();
        const edgeZone = 56;
        const y = lastClientYRef.current;
        const from = activeDragIndexRef.current;
        const hover = hoverTargetIndexRef.current;
        const minBound = from !== null && from > queueIndex ? queueIndex + 1 : firstVisibleIndex;
        const maxBound = firstVisibleIndex + dragRowsRef.current.length - 1;

        let speed = 0;
        if (y < rect.top + edgeZone && (hover === null || hover > minBound)) {
          const factor = Math.min(1, (rect.top + edgeZone - y) / edgeZone);
          speed = -Math.max(2, Math.round(factor * 10));
        } else if (y > rect.bottom - edgeZone && (hover === null || hover < maxBound)) {
          const factor = Math.min(1, (y - (rect.bottom - edgeZone)) / edgeZone);
          speed = Math.max(2, Math.round(factor * 10));
        }
        if (speed !== 0) {
          const prevScroll = container.scrollTop;
          const maxScroll = initialMaxScrollRef.current;
          const nextScroll = Math.max(0, Math.min(maxScroll, prevScroll + speed));
          if (nextScroll !== prevScroll) {
            container.scrollTop = nextScroll;
            updateGripDrag(lastClientYRef.current);
          }
        }
      }
      autoScrollRafRef.current = requestAnimationFrame(autoScrollTick);
    };
    autoScrollRafRef.current = requestAnimationFrame(autoScrollTick);

    return () => {
      if (autoScrollRafRef.current !== null) {
        cancelAnimationFrame(autoScrollRafRef.current);
        autoScrollRafRef.current = null;
      }
    };
  }, [activeDragIndex, queueIndex, firstVisibleIndex, updateGripDrag]);

  const historyCount = Math.max(0, Math.min(30, queueIndex, queue.length));
  const upNextCount = Math.max(0, queue.length - queueIndex - 1);
  const crossesNowPlaying = activeDragIndex !== null && hoverTargetIndex !== null &&
    activeDragIndex < queueIndex && hoverTargetIndex >= queueIndex;

  return (
    <div
      ref={backdropRef}
      className={cn(
        'fixed inset-0 z-[220] flex items-end landscape:items-center sm:items-center justify-center p-0 landscape:p-3 sm:p-4 bg-black/75',
        !openedViaGesture && 'veena-fade-in'
      )}
      role="dialog"
      aria-modal="true"
      aria-label="Up Next Queue"
      onClick={onClose}
    >
      <div
        ref={sheetRef}
        onClick={(e) => e.stopPropagation()}
        style={{ contain: 'layout style' }}
        className={cn(
          'relative z-10 w-full max-w-lg rounded-t-3xl landscape:rounded-3xl sm:rounded-3xl h-[82vh] landscape:h-[88vh] max-h-[740px]',
          'bg-[#0A0A0F]/[0.97] border border-white/[0.14] shadow-[0_24px_64px_rgba(0,0,0,0.9),inset_0_1px_1px_rgba(255,255,255,0.2)]',
          !openedViaGesture && 'veena-sheet-in',
          'flex flex-col p-4 sm:p-5 overflow-hidden transform-gpu will-change-transform'
        )}
      >
        <div className="absolute top-0 left-8 right-8 h-[1px] bg-gradient-to-r from-transparent via-white/30 to-transparent pointer-events-none" />

        {/* Pull bar */}
        <div
          onPointerDown={handleSheetPointerDown}
          onPointerMove={handleSheetPointerMove}
          onPointerUp={handleSheetPointerUp}
          onPointerCancel={handleSheetPointerUp}
          onClick={() => {
            if (dragDeltaY.current > 4) return;
            hapticLight();
            onClose();
          }}
          className="flex flex-col items-center justify-center -mt-1 mb-2 pt-1 pb-2.5 cursor-grab active:cursor-grabbing select-none touch-none"
          title="Drag down or tap to close"
        >
          <div className="w-12 h-1.5 rounded-full bg-white/30 hover:bg-white/50 transition-colors pointer-events-none" />
        </div>

        {/* Toast Portal */}
        {typeof document !== 'undefined' && toastMessage && createPortal(
          <div className="fixed top-8 left-1/2 z-[9999] w-max max-w-[calc(100vw-24px)] flex items-center gap-2.5 px-4 py-2 rounded-[20px] bg-[#121218]/95 backdrop-blur-2xl border border-white/20 shadow-[0_16px_40px_rgba(0,0,0,0.9)] veena-toast-in pointer-events-none">
            {toastMessage.type === 'liked' ? (
              <Heart size={12} fill="#FA2D48" className="text-[#FA2D48] shrink-0" />
            ) : toastMessage.type === 'saved' ? (
              <ListPlus size={12} className="text-amber-300 shrink-0" />
            ) : (
              <Trash2 size={12} className="text-white/60 shrink-0" />
            )}
            <span className="text-xs font-medium text-white tracking-tight leading-snug line-clamp-2 min-w-0">{toastMessage.text}</span>
          </div>,
          document.body
        )}

        {/* Header */}
        <div
          onPointerDown={handleSheetPointerDown}
          onPointerMove={handleSheetPointerMove}
          onPointerUp={handleSheetPointerUp}
          onPointerCancel={handleSheetPointerUp}
          className="flex items-center justify-between gap-2 pb-3 border-b border-white/[0.08] flex-shrink-0 touch-none select-none"
        >
          <div className="min-w-0 flex-1 pr-2">
            <h2 className="text-white font-bold text-base tracking-tight">Queue</h2>
            <p className="text-white/45 text-xs font-medium whitespace-nowrap truncate">
              {upNextCount > 0 ? `${upNextCount} up next` : 'End of queue'}
              {historyCount > 0 ? ` · ${historyCount} played` : ''}
            </p>
          </div>

          <div
            className="flex items-center gap-2 shrink-0"
            onPointerDown={(e) => e.stopPropagation()}
          >
            {queue.length > 0 && (
              <button
                onClick={handleSavePlaylist}
                className={cn(
                  'p-2 rounded-full border active:scale-90 transition-all',
                  isSaved
                    ? 'bg-amber-500/20 border-amber-500/40 text-amber-300'
                    : 'bg-white/[0.08] border-white/10 text-white/70 hover:text-white'
                )}
                title={isSaved ? 'Saved to Playlists' : 'Save queue as playlist'}
                aria-label="Save queue as playlist"
              >
                {isSaved ? <ListMusic size={15} /> : <ListPlus size={15} />}
              </button>
            )}
            {upNextCount > 0 && (
              <button
                onClick={() => {
                  hapticLight();
                  onClearQueue();
                }}
                className="p-2 rounded-full bg-white/[0.08] border border-white/10 active:scale-90 text-white/70 hover:text-[#FA2D48] transition-all"
                title="Clear Up Next"
                aria-label="Clear Up Next"
              >
                <Trash2 size={15} />
              </button>
            )}
            <button
              onClick={onClose}
              className="p-2 rounded-full bg-white/[0.08] border border-white/10 active:scale-90 text-white/70 hover:text-white transition-all"
              aria-label="Close"
            >
              <X size={15} />
            </button>
          </div>
        </div>

        {/* YouTube Music Style Single Continuous List: History (Above) -> Active Track (Focused) -> Up Next (Below) */}
        <div
          ref={scrollContainerRef}
          className="flex-1 overflow-y-auto overflow-x-hidden overscroll-y-contain touch-pan-y space-y-1.5 pt-3 pr-0.5 scrollbar-none"
        >
          {queue.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-14 text-center gap-2">
              <Music2 size={28} className="text-white/20" />
              <p className="text-white/45 text-xs">Queue is empty</p>
            </div>
          ) : (
            queue.slice(firstVisibleIndex).map((track, visibleIndex) => {
              const idx = firstVisibleIndex + visibleIndex;
              const isCurrent = idx === queueIndex;
              const isHistory = idx < queueIndex;
              const isFirstHistory = visibleIndex === 0 && historyCount > 0;
              const isAutoplay = track.queueOrigin === 'autoplay';
              const startsSection = idx === queueIndex + 1 ? isAutoplay :
                idx > queueIndex + 1 && isAutoplay !== (queue[idx - 1]?.queueOrigin === 'autoplay');
              const isBeingDragged = idx === activeDragIndex;

              let translateY = 0;
              if (isBeingDragged) {
                translateY = dragOffsetY;
              } else if (!crossesNowPlaying && activeDragIndex !== null && hoverTargetIndex !== null) {
                if (activeDragIndex < hoverTargetIndex && idx > activeDragIndex && idx <= hoverTargetIndex) {
                  translateY = -itemHeightRef.current;
                } else if (activeDragIndex > hoverTargetIndex && idx >= hoverTargetIndex && idx < activeDragIndex) {
                  translateY = itemHeightRef.current;
                }
              }

              const originTag =
                !isCurrent && !isHistory && track.queueOrigin === 'play_next'
                  ? 'Play Next'
                  : !isCurrent && !isHistory && track.queueOrigin === 'added'
                    ? 'Queued'
                    : null;

              return (
                <React.Fragment key={`${track.id}_${idx}`}>
                  {isFirstHistory && (
                    <div className="flex items-center gap-1.5 px-1.5 pt-0.5 pb-1 text-[10px] font-mono uppercase tracking-widest text-white/35">
                      <History size={11} />
                      <span>Played Earlier</span>
                    </div>
                  )}

                  {isCurrent && isHistory === false && historyCount > 0 && (
                    <div className="flex items-center gap-1.5 px-1.5 pt-2 pb-1 text-[10px] font-mono uppercase tracking-widest text-[#FA2D48]">
                      <span>Now Playing</span>
                      <MusicalWaves isPlaying={isPlaying} size="xs" color="#FA2D48" barCount={3} />
                    </div>
                  )}

                  {startsSection && (
                    <div className="px-1.5 pt-2.5 pb-1 text-[10px] font-mono font-bold uppercase tracking-widest text-white/45">
                      {isAutoplay ? 'Recommended for you' : 'Up Next'}
                    </div>
                  )}

                  <div
                    data-queue-index={idx}
                    data-queue-origin={track.queueOrigin}
                    onClick={() => {
                      if (isBeingDragged) return;
                      hapticSelection();
                      onSelectTrack(idx);
                    }}
                    style={{
                      transform: translateY !== 0 ? `translate3d(0, ${translateY}px, 0)${isBeingDragged ? ' scale(1.02)' : ''}` : undefined,
                      zIndex: isBeingDragged ? 40 : 1,
                      transition: isBeingDragged ? 'none' : 'transform 0.18s cubic-bezier(0.32, 0.72, 0, 1)',
                    }}
                    className={cn(
                      'veena-list-row relative flex items-center justify-between p-2.5 rounded-2xl border select-none cursor-pointer transition-colors',
                      crossesNowPlaying && idx === hoverTargetIndex &&
                        'after:pointer-events-none after:absolute after:inset-x-2 after:-bottom-1 after:h-0.5 after:rounded-full after:bg-[#FA2D48]',
                      isBeingDragged
                        ? 'bg-white/[0.12] border-white/35 shadow-[0_18px_40px_rgba(0,0,0,0.85)]'
                        : isCurrent
                          ? 'bg-gradient-to-r from-[#FA2D48]/18 via-white/[0.04] to-transparent border-[#FA2D48]/45 shadow-[0_6px_24px_rgba(250,45,72,0.18)]'
                          : isHistory
                            ? 'bg-white/[0.015] border-white/[0.05] opacity-60 hover:opacity-90'
                            : 'bg-white/[0.025] border-white/[0.08] hover:bg-white/[0.05]'
                    )}
                  >
                    <div className="flex items-center gap-3 min-w-0 flex-1">
                      <div className={cn(
                        'relative w-10 h-10 rounded-xl overflow-hidden bg-white/5 flex-shrink-0 ring-1',
                        isCurrent ? 'ring-[#FA2D48]/60' : 'ring-white/10'
                      )}>
                        <CachedImage
                          src={track.artworkUrl}
                          alt={track.title}
                          className="w-full h-full object-cover"
                        />
                        {isCurrent && (
                          <div className="absolute inset-0 bg-black/45 flex items-center justify-center">
                            <MusicalWaves isPlaying={isPlaying} size="sm" color="#FA2D48" />
                          </div>
                        )}
                      </div>

                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 min-w-0">
                          {isCurrent ? (
                            <MarqueeText
                              as="p"
                              text={track.title}
                              active
                              containerClassName="flex-1 min-w-0"
                              className="text-xs sm:text-sm font-semibold text-[#FA2D48]"
                            />
                          ) : (
                            <p className="flex-1 min-w-0 truncate text-xs sm:text-sm font-semibold text-white">
                              {track.title}
                            </p>
                          )}
                          {originTag && (
                            <span className="text-[9px] text-white/45 font-medium shrink-0">
                              · {originTag}
                            </span>
                          )}
                        </div>
                        {isCurrent ? (
                          <MarqueeText
                            as="p"
                            text={track.artist}
                            active
                            containerClassName="mt-0.5"
                            className="text-white/45 text-[11px] font-medium"
                          />
                        ) : (
                          <p className="mt-0.5 truncate text-white/45 text-[11px] font-medium">
                            {track.artist}
                          </p>
                        )}
                      </div>
                    </div>

                    <div
                      className="flex items-center gap-2 ml-1.5 flex-shrink-0"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {isCurrent && (
                        <MusicalWaves isPlaying={isPlaying} size="sm" color="#FA2D48" barCount={4} className="mr-0.5" />
                      )}
                      <button
                        onClick={(e) => handleToggleLike(track, e)}
                        className={cn(
                          'p-1.5 rounded-lg active:scale-90 transition-transform',
                          localLikedIds.has(track.id) ? 'text-[#FA2D48]' : 'text-white/40 hover:text-white'
                        )}
                        aria-label={localLikedIds.has(track.id) ? 'Unlike' : 'Like'}
                      >
                        <Heart size={14} fill={localLikedIds.has(track.id) ? '#FA2D48' : 'none'} />
                      </button>

                      {!isCurrent && (
                        <>
                          <div
                            onPointerDown={(e) => {
                              if (!e.isPrimary || e.button !== 0) return;
                              e.stopPropagation();
                              e.preventDefault();
                              e.currentTarget.setPointerCapture(e.pointerId);
                              startGripDrag(idx, e.clientY);
                            }}
                            onPointerMove={(e) => { if (e.isPrimary) updateGripDrag(e.clientY); }}
                            onPointerUp={(e) => {
                              if (!e.isPrimary) return;
                              updateGripDrag(e.clientY);
                              finishGripDrag(true);
                            }}
                            onPointerCancel={() => finishGripDrag(false)}
                            onLostPointerCapture={() => finishGripDrag(false)}
                            onContextMenu={(e) => e.preventDefault()}
                            style={{ touchAction: 'none', WebkitUserSelect: 'none' }}
                            className="p-2 -m-0.5 rounded-lg text-white/40 hover:text-white cursor-grab active:cursor-grabbing select-none"
                            title="Drag to reorder"
                            aria-label="Drag to reorder"
                          >
                            <GripVertical size={15} />
                          </div>

                          <button
                            onClick={() => {
                              hapticLight();
                              onMoveTrack(idx, idx - 1);
                            }}
                            disabled={idx === 0}
                            className="hidden sm:inline-flex p-1 rounded-lg text-white/45 disabled:opacity-20 hover:text-white"
                            aria-label="Move Up"
                          >
                            <ChevronUp size={14} />
                          </button>
                          <button
                            onClick={() => {
                              hapticLight();
                              onMoveTrack(idx, idx + 1);
                            }}
                            disabled={idx >= queue.length - 1}
                            className="hidden sm:inline-flex p-1 rounded-lg text-white/45 disabled:opacity-20 hover:text-white"
                            aria-label="Move Down"
                          >
                            <ChevronDown size={14} />
                          </button>
                          <button
                            onClick={() => {
                              hapticLight();
                              onRemoveTrack(idx);
                            }}
                            className="p-1.5 rounded-lg text-white/45 hover:text-[#FA2D48] active:scale-90 transition-transform"
                            aria-label="Remove"
                          >
                            <X size={13} />
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                  {isCurrent && (
                    <div className="flex items-center justify-between gap-2 px-1.5 pt-2.5 pb-1">
                      <span className="text-[10px] font-mono font-bold uppercase tracking-widest text-white/45">
                        Up Next · {upNextCount}
                      </span>
                      {onToggleAutoplayRadio && (
                        <button
                          type="button"
                          aria-pressed={autoplayRadio}
                          title="Automatically queue songs similar to what’s playing"
                          onClick={() => { hapticSelection(); onToggleAutoplayRadio(); }}
                          className={cn(
                            'flex shrink-0 items-center gap-1.5 min-h-[32px] px-2.5 py-1 rounded-full text-[11px] font-semibold border transition-all active:scale-95',
                            autoplayRadio
                              ? 'bg-[#FA2D48]/15 border-[#FA2D48]/40 text-[#FA2D48]'
                              : 'bg-white/[0.06] border-white/10 text-white/50 hover:text-white/80'
                          )}
                        >
                          <Radio size={11} /><span>Auto-Queue</span>
                        </button>
                      )}
                    </div>
                  )}
                </React.Fragment>
              );
            })
          )}
          {queue.length > 0 && autoplayRadio && !queue.slice(queueIndex + 1).some(track => track.queueOrigin === 'autoplay') && (
            <p role="status" className="px-2 py-3 text-xs text-white/50">
              {autoplayLoading ? 'Finding similar songs…' : 'No new recommendations right now.'}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
