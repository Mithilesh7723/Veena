import React, { useState, useEffect, useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import {
  PlayCircle, Disc3, Search, FolderHeart, User2, Radio, Cloud,
  Music2, ListMusic, Volume2, VolumeX, Heart, Zap,
  Play, Pause, SkipBack, SkipForward, Shuffle, Repeat, Repeat1,
  Compass, Share2, Flame, SlidersHorizontal, AlertCircle, ShieldAlert, Settings,
} from 'lucide-react';
import { cn } from '@/lib/utils';

import { App as CapApp } from '@capacitor/app';
import HomeExplore from '@/components/HomeExplore';
import BrowseView from '@/components/BrowseView';
import SearchExplore from '@/components/SearchExplore';
import PlaylistView from '@/components/PlaylistView';
import PersonaRadar from '@/components/PersonaRadar';
import PlayerDock from '@/components/PlayerDock';
import FullscreenPlayer from '@/components/FullscreenPlayer';
import QualitySelectorModal from '@/components/QualitySelectorModal';
import PartyModeModal from '@/components/PartyModeModal';
import ProfileModal from '@/components/ProfileModal';
import StandByDock from '@/components/StandByDock';
import QueueDrawer from '@/components/QueueDrawer';
import EqualizerModal from '@/components/EqualizerModal';
import SleepTimerModal from '@/components/SleepTimerModal';
import AddToPlaylistModal from '@/components/AddToPlaylistModal';
import LoadingScreen from '@/components/LoadingScreen';
import AvatarIcon, { getUserAvatar } from '@/components/ui/AvatarIcon';

// Memoized views to avoid re-rendering entire screen during high-frequency audio playback
const MemoHomeExplore = React.memo(HomeExplore);
const MemoBrowseView = React.memo(BrowseView);
const MemoSearchExplore = React.memo(SearchExplore);
const MemoPlaylistView = React.memo(PlaylistView);
const MemoPersonaRadar = React.memo(PersonaRadar);

import { engine } from '@/services/audioEngine';
import { buildTrack, fetchLyrics, CURATED_TRACKS, type SearchResult } from '@/services/musicApi';
import { hapticSelection, hapticLight, hapticSuccess } from '@/services/haptics';
import { mediaNotificationService } from '@/services/mediaNotification';
import { partyClient, type PartyConnectionState } from '@/services/partySync';
import {
  appendHistory, getAllLikedTrackIds, toggleLikeTrack,
  downloadTrack, isTrackDownloaded, toggleDownloadTrack,
  subscribeToDownloads, savePlaylist, deletePlaylist, deduplicateQueuePlaylists,
} from '@/services/offlineStorage';
import { precacheAppImages } from '@/services/imageOfflineCache';
import { sleepTimerService } from '@/services/sleepTimer';
import { handleBackGesture } from '@/services/backHandler';
import type { PlayerState, Track, LyricLine, AudioQuality, PartyPeer, Playlist } from '@/types/music';

type NavTab = 'home' | 'browse' | 'library' | 'search' | 'persona';

const DEFAULT_STATE: PlayerState = {
  currentTrack: CURATED_TRACKS[0] as Track,
  queue: CURATED_TRACKS as Track[],
  queueIndex: 0,
  isPlaying: false,
  progress: 0,
  volume: 0.85,
  isMuted: false,
  shuffle: false,
  repeat: 'none',
  quality: 'lossless',
  losslessHz: 192000,
  isBuffering: false,
};

// Bespoke Luxury VEENA Script Logo (User Provided, No Studio Badge)
function VeenaLogo({ size = 'md' }: { size?: 'sm' | 'md' | 'lg' }) {
  const heightClass = size === 'sm' ? 'h-7' : size === 'lg' ? 'h-10' : 'h-8';
  return (
    <div className="flex items-center select-none active:scale-95 transition-transform">
      <img
        src="/veena-gold-logo.png"
        alt="Veena"
        className={cn(heightClass, 'w-auto object-contain filter drop-shadow-[0_2px_12px_rgba(212,175,55,0.45)]')}
      />
    </div>
  );
}

export default function App() {
  const [playerState, setPlayerState] = useState<PlayerState>(DEFAULT_STATE);
  const [fullscreen, setFullscreen] = useState(false);
  const [showQuality, setShowQuality] = useState(false);
  const [showParty, setShowParty] = useState(false);
  const [showProfile, setShowProfile] = useState(false);
  const [userAvatar, setUserAvatarState] = useState(() => getUserAvatar());
  const [showQueue, setShowQueue] = useState(false);
  const [showEqualizer, setShowEqualizer] = useState(false);
  const [showSleepTimer, setShowSleepTimer] = useState(false);
  const [showAddToPlaylist, setShowAddToPlaylist] = useState(false);
  const [activeTab, setActiveTab] = useState<NavTab>('home');
  const [lyrics, setLyrics] = useState<LyricLine[]>([]);
  const [analyser, setAnalyser] = useState<AnalyserNode | null>(null);
  const [likedIds, setLikedIds] = useState<Set<string>>(new Set());
  const [isPartyHost, setIsPartyHost] = useState(false);
  const [partyCode, setPartyCode] = useState('');
  const [partyPeers, setPartyPeers] = useState<PartyPeer[]>([]);
  const [partyConnectionState, setPartyConnectionState] = useState<PartyConnectionState>('idle');
  const [isCurrentDownloaded, setIsCurrentDownloaded] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState<{ isDownloading: boolean; percent: number }>({ isDownloading: false, percent: 0 });
  const [isLoadingLaunch, setIsLoadingLaunch] = useState(true);
  const [savedQueuePlaylistId, setSavedQueuePlaylistId] = useState<string | null>(null);

  // Dynamic Island Top Toast for Party & System Announcements
  const [partyToast, setPartyToast] = useState<{ text: string; type: 'info' | 'warning' | 'error' } | null>(null);
  const partyToastTimer = useRef<NodeJS.Timeout | null>(null);

  const showPartyToast = useCallback((text: string, type: 'info' | 'warning' | 'error' = 'info') => {
    if (partyToastTimer.current) clearTimeout(partyToastTimer.current);
    setPartyToast({ text, type });
    partyToastTimer.current = setTimeout(() => {
      setPartyToast(null);
    }, 3000);
  }, []);

  const partyCodeRef = useRef(partyCode);
  const isPartyHostRef = useRef(isPartyHost);

  useEffect(() => {
    partyCodeRef.current = partyCode;
    isPartyHostRef.current = isPartyHost;
    engine.isPartyGuest = !!(partyCode && !isPartyHost);
  }, [partyCode, isPartyHost]);

  useEffect(() => {
    deduplicateQueuePlaylists().catch(() => {});
  }, []);

  // Landscape and StandBy Clock mode
  const [isLandscape, setIsLandscape] = useState(false);
  const [standByDismissed, setStandByDismissed] = useState(false);
  const [manualStandBy, setManualStandBy] = useState(false);
  const [autoStandByEnabled, setAutoStandByEnabled] = useState(() => {
    try {
      return localStorage.getItem('veena_auto_standby') !== 'false';
    } catch {
      return true;
    }
  });

  useEffect(() => {
    const onAutoStandByChanged = (e: Event) => {
      const custom = e as CustomEvent<{ enabled: boolean }>;
      setAutoStandByEnabled(custom.detail?.enabled ?? true);
    };
    window.addEventListener('veena_auto_standby_changed', onAutoStandByChanged);
    return () => window.removeEventListener('veena_auto_standby_changed', onAutoStandByChanged);
  }, []);

  // Listen for native Android widget open_fullscreen intent and app url open
  useEffect(() => {
    const handleOpenFullscreen = () => {
      setFullscreen(true);
    };
    window.addEventListener('veena:open_fullscreen', handleOpenFullscreen);

    if (typeof window !== 'undefined' && (window.location.search.includes('open_fullscreen=true') || window.location.hash.includes('open_fullscreen=true'))) {
      setFullscreen(true);
    }

    let urlListenerSub: any = null;
    CapApp.addListener('appUrlOpen', (event) => {
      if (event?.url && (event.url.includes('open_fullscreen=true') || event.url.includes('fullscreen=true'))) {
        setFullscreen(true);
      }
    }).then(sub => {
      urlListenerSub = sub;
    }).catch(() => {});

    return () => {
      window.removeEventListener('veena:open_fullscreen', handleOpenFullscreen);
      if (urlListenerSub && typeof urlListenerSub.remove === 'function') {
        urlListenerSub.remove();
      }
    };
  }, []);

  useEffect(() => {
    let timeoutId: any = null;
    const checkOrientation = () => {
      if (typeof window === 'undefined') return;
      // Guard: if user is typing or keyboard is visible, don't toggle landscape
      if (isInputFocused()) return;

      const w = window.innerWidth;
      const h = window.innerHeight;
      const isLand = w > h && (w / h >= 1.2);
      setIsLandscape(isLand);
      if (!isLand) {
        setStandByDismissed(false);
        setManualStandBy(false);
      }
    };

    const debouncedCheck = () => {
      if (timeoutId) clearTimeout(timeoutId);
      timeoutId = setTimeout(checkOrientation, 50);
    };

    checkOrientation();
    window.addEventListener('resize', debouncedCheck);
    window.addEventListener('orientationchange', debouncedCheck);
    return () => {
      if (timeoutId) clearTimeout(timeoutId);
      window.removeEventListener('resize', debouncedCheck);
      window.removeEventListener('orientationchange', debouncedCheck);
    };
  }, []);

  const anyModalActive = showProfile || showParty || showEqualizer || showAddToPlaylist || showSleepTimer || showQuality;

  // Check if keyboard / text field is focused so rotation doesn't hijack user input
  const isInputFocused = () => {
    if (typeof document === 'undefined') return false;
    const el = document.activeElement;
    if (!el) return false;
    const tag = el.tagName.toLowerCase();
    return tag === 'input' || tag === 'textarea' || (el as HTMLElement).isContentEditable;
  };

  // StandBy Clock mode: active when explicitly toggled OR auto in landscape (only when auto-dock enabled, no modals open, and user not typing)
  const isStandByActive = manualStandBy || (!standByDismissed && isLandscape && autoStandByEnabled && !anyModalActive && !isInputFocused());

  const updateState = useCallback((patch: Partial<PlayerState>) => {
    setPlayerState(prev => ({ ...prev, ...patch }));
  }, []);

  // Back button state reference for gesture handling
  const stateRef = useRef({
    showSleepTimer,
    showAddToPlaylist,
    showEqualizer,
    showParty,
    showProfile,
    showQueue,
    showQuality,
    fullscreen,
    isStandByActive,
    activeTab,
    manualStandBy,
  });
  stateRef.current = {
    showSleepTimer,
    showAddToPlaylist,
    showEqualizer,
    showParty,
    showProfile,
    showQueue,
    showQuality,
    fullscreen,
    isStandByActive,
    activeTab,
    manualStandBy,
  };

  const dismissTopOverlay = useCallback(() => {
    // 1. Check custom registered child handlers (sub-views, picker modals)
    if (handleBackGesture()) return true;

    const s = stateRef.current;
    if (s.showProfile) { setShowProfile(false); return true; }
    if (s.showSleepTimer) { setShowSleepTimer(false); return true; }
    if (s.showAddToPlaylist) { setShowAddToPlaylist(false); return true; }
    if (s.showEqualizer) { setShowEqualizer(false); return true; }
    if (s.showParty) { setShowParty(false); return true; }
    if (s.showQueue) { setShowQueue(false); return true; }
    if (s.showQuality) { setShowQuality(false); return true; }
    if (s.isStandByActive) { 
      setStandByDismissed(true); 
      if (s.manualStandBy) {
        setManualStandBy(false);
        mediaNotificationService.setScreenOrientation('portrait');
        setTimeout(() => {
          mediaNotificationService.setScreenOrientation('unspecified');
        }, 350);
      }
      return true; 
    }
    if (s.fullscreen) { setFullscreen(false); return true; }
    if (s.activeTab !== 'home') { setActiveTab('home'); return true; }
    return false;
  }, []);

  // Push history state when any overlay/modal opens so system back navigates it
  useEffect(() => {
    const hasOverlay = showSleepTimer || showAddToPlaylist || showEqualizer || showParty || showProfile || showQueue || showQuality || fullscreen || isStandByActive;
    if (hasOverlay) {
      window.history.pushState({ overlay: true }, '');
    }
  }, [showSleepTimer, showAddToPlaylist, showEqualizer, showParty, showProfile, showQueue, showQuality, fullscreen, isStandByActive]);

  // Dual-layer back listener: Capacitor hardware back + popstate + left-edge touch swipe
  useEffect(() => {
    let sub: any;
    try {
      sub = CapApp.addListener('backButton', () => {
        const dismissed = dismissTopOverlay();
        if (!dismissed) {
          CapApp.minimizeApp();
        }
      });
    } catch (_) {}

    const onPopState = () => {
      dismissTopOverlay();
    };
    window.addEventListener('popstate', onPopState);

    // Native-like left edge swipe detection (leftmost 35px swiped right)
    let startX = 0;
    let startY = 0;
    let isEdgeSwipe = false;

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length === 1) {
        const x = e.touches[0].clientX;
        if (x <= 35) {
          startX = x;
          startY = e.touches[0].clientY;
          isEdgeSwipe = true;
        }
      }
    };

    const onTouchEnd = (e: TouchEvent) => {
      if (!isEdgeSwipe) return;
      isEdgeSwipe = false;
      const endX = e.changedTouches[0].clientX;
      const endY = e.changedTouches[0].clientY;
      const dx = endX - startX;
      const dy = Math.abs(endY - startY);

      if (dx > 45 && dy < 50) {
        dismissTopOverlay();
      }
    };

    window.addEventListener('touchstart', onTouchStart, { passive: true });
    window.addEventListener('touchend', onTouchEnd, { passive: true });

    return () => {
      if (sub && typeof sub.remove === 'function') {
        sub.remove();
      }
      window.removeEventListener('popstate', onPopState);
      window.removeEventListener('touchstart', onTouchStart);
      window.removeEventListener('touchend', onTouchEnd);
    };
  }, [dismissTopOverlay]);

  // Connect sleep timer pause callback
  useEffect(() => {
    sleepTimerService.setTriggerCallback(() => {
      engine.pause();
    });
  }, []);

  // Sync initial liked track IDs from offline storage
  useEffect(() => {
    getAllLikedTrackIds().then(setLikedIds);
  }, []);

  // Precache images and track download status of currently playing track
  useEffect(() => {
    precacheAppImages();
    const curId = playerState.currentTrack?.id;
    if (curId) {
      isTrackDownloaded(curId).then(setIsCurrentDownloaded);
    }
    return subscribeToDownloads((downloads) => {
      const id = playerState.currentTrack?.id;
      if (id && downloads.has(id)) {
        const item = downloads.get(id)!;
        setDownloadProgress({ isDownloading: true, percent: item.percent });
      } else {
        setDownloadProgress({ isDownloading: false, percent: 0 });
        if (id) {
          isTrackDownloaded(id).then(setIsCurrentDownloaded);
        }
      }
    });
  }, [playerState.currentTrack?.id]);

  const handleDownloadCurrent = useCallback(async () => {
    const tr = playerState.currentTrack;
    if (!tr) return;
    try {
      hapticSelection();
      const isDownloaded = await toggleDownloadTrack(tr);
      setIsCurrentDownloaded(isDownloaded);
      if (isDownloaded) {
        hapticSelection();
      }
    } catch (e) {
      console.warn('Failed to toggle download track', e);
    }
  }, [playerState.currentTrack]);

  const handleToggleLikeTrack = useCallback(async (tr: Track) => {
    hapticSelection();
    const isNowLiked = await toggleLikeTrack(tr);
    setLikedIds(prev => {
      const next = new Set(prev);
      if (isNowLiked) next.add(tr.id);
      else next.delete(tr.id);
      return next;
    });
    return isNowLiked;
  }, []);

  const handleToggleLike = useCallback(async () => {
    const tr = playerState.currentTrack;
    if (!tr) return;
    await handleToggleLikeTrack(tr);
  }, [playerState.currentTrack, handleToggleLikeTrack]);

  // ---- Engine initialization -----------------------------------------------
  useEffect(() => {
    mediaNotificationService.init();

    engine.init().then(() => {
      setAnalyser(engine.getAnalyser());
      engine.setVolume(DEFAULT_STATE.volume);
      engine.setQuality(DEFAULT_STATE.quality);
      engine.setLosslessHz(DEFAULT_STATE.losslessHz);
      engine.queue = [...CURATED_TRACKS as Track[]];
      if (CURATED_TRACKS.length > 0) {
        engine.loadTrack(CURATED_TRACKS[0] as Track, false);
      }
    });

    engine.onPlayStateChange = (playing) => {
      updateState({ isPlaying: playing });
      mediaNotificationService.syncPlayState(playing, engine.currentTime);
      if (partyCodeRef.current && isPartyHostRef.current) {
        if (partyClient.suppressNextBroadcast) {
          partyClient.suppressNextBroadcast = false;
          return;
        }
        if (playing) {
          if (engine.currentTrack) {
            const scheduledAt = partyClient.broadcastPlay(engine.currentTrack, engine.currentTime);
            partyClient.startEngineDriftCorrection(engine, scheduledAt, engine.currentTime);
          }
        } else {
          partyClient.broadcastPause();
          partyClient.stopDriftCorrection();
        }
      }
    };
    engine.onProgressUpdate = (progress, cur) => {
      updateState({ progress });
      mediaNotificationService.updatePlaybackPosition(cur, engine.isPlaying);
    };
    engine.onBuffering = (isBuffering) => updateState({ isBuffering });
    engine.onTrackChange = (track) => {
      updateState({ currentTrack: track });
      mediaNotificationService.notifyTrackChange(track, engine.isPlaying, engine.currentTime, track.duration);
      mediaNotificationService.showTrackNotification(track.title, track.artist, track.artworkUrl);
      fetchLyrics(track.title, track.artist, track.duration).then(setLyrics).catch(() => setLyrics([]));
      if (partyCodeRef.current && isPartyHostRef.current) {
        if (partyClient.suppressNextBroadcast) {
          partyClient.suppressNextBroadcast = false;
        } else {
          const scheduledAt = partyClient.broadcastPlay(track, 0);
          partyClient.startEngineDriftCorrection(engine, scheduledAt, 0);
        }
      }
    };
    engine.onError = (err) => console.error('[VEENA Audio]', err);
    engine.onTrackEnd = () => {
      sleepTimerService.onTrackEnded();
      const t = engine.currentTrack;
      if (t) {
        appendHistory({
          trackId: t.id,
          trackTitle: t.title,
          artist: t.artist,
          startedAt: Date.now() - (engine.currentTime * 1000),
          durationPlayed: engine.currentTime,
          completionRatio: engine.duration ? engine.currentTime / engine.duration : 0,
          quality: playerState.quality,
        }).catch(() => {});
      }
      if (partyCodeRef.current && isPartyHostRef.current) {
        partyClient.requestNext();
      }
    };

    return () => {
      mediaNotificationService.destroy();
      engine.destroy();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const lastTrackClickTime = useRef(0);
  const lastClickedTrackId = useRef<string | null>(null);

  // ---- Playback Handlers ----------------------------------------------------
  const searchSelectSeq = useRef(0);

  const handlePlaySingleTrack = useCallback((track: Track) => {
    const now = Date.now();
    // Prevent double clicking the exact same track within 350ms
    if (lastClickedTrackId.current === track.id && now - lastTrackClickTime.current < 350) {
      return;
    }
    // Rate limit rapid clicks between tracks to at least 300ms
    if (now - lastTrackClickTime.current < 300) {
      return;
    }
    lastTrackClickTime.current = now;
    lastClickedTrackId.current = track.id;

    if (playerState.currentTrack?.id === track.id && playerState.isPlaying) {
      return;
    }

    if (partyCodeRef.current && !isPartyHostRef.current) {
      if (partyClient.djDemocracy) {
        partyClient.broadcastPlay(track, 0);
      } else {
        showPartyToast('Host locked controls • DJ Democracy is off', 'warning');
      }
      return;
    }

    engine.loadTrack(track, true);
  }, [playerState.currentTrack?.id, playerState.isPlaying, showPartyToast]);

  const handleNextTrack = useCallback(() => {
    if (partyCodeRef.current) {
      if (isPartyHostRef.current || partyClient.djDemocracy) {
        partyClient.requestNext();
      } else {
        showPartyToast('Host locked controls • DJ Democracy is off', 'warning');
      }
      return;
    }
    engine.next();
  }, [showPartyToast]);

  const handlePrevTrack = useCallback(() => {
    if (partyCodeRef.current) {
      if (isPartyHostRef.current || partyClient.djDemocracy) {
        partyClient.requestPrev();
      } else {
        showPartyToast('Host locked controls • DJ Democracy is off', 'warning');
      }
      return;
    }
    engine.prev();
  }, [showPartyToast]);

  const handlePlay = useCallback(() => {
    if (partyCodeRef.current && !isPartyHostRef.current) {
      if (partyClient.djDemocracy) {
        if (engine.currentTrack) {
          const scheduledAt = partyClient.broadcastPlay(engine.currentTrack, engine.currentTime);
          partyClient.suppressNextBroadcast = true;
          engine.syncPlay(scheduledAt, engine.currentTime, () => partyClient.serverNow());
          partyClient.startEngineDriftCorrection(engine, scheduledAt, engine.currentTime);
        } else {
          engine.play();
        }
      } else {
        engine.play();
      }
      return;
    }
    engine.play();
  }, []);

  const handlePause = useCallback(() => {
    if (partyCodeRef.current && !isPartyHostRef.current) {
      if (partyClient.djDemocracy) {
        partyClient.broadcastPause();
        partyClient.suppressNextBroadcast = true;
        engine.pause();
        partyClient.stopDriftCorrection();
      } else {
        engine.pause();
      }
      return;
    }
    engine.pause();
  }, []);

  const handleSeek = useCallback((ratio: number) => {
    if (partyCodeRef.current && !isPartyHostRef.current && !partyClient.djDemocracy) {
      showPartyToast('Host locked controls • DJ Democracy is off', 'warning');
      return;
    }
    engine.seek(ratio);
    if (partyCodeRef.current && (isPartyHostRef.current || partyClient.djDemocracy) && playerState.currentTrack) {
      const pos = ratio * (playerState.currentTrack.duration || 0);
      partyClient.broadcastSeek(pos);
    }
  }, [playerState.currentTrack, showPartyToast]);

  const handlePlayAlbum = useCallback((tracks: Track[], title: string, artworkUrl?: string) => {
    if (!tracks.length) return;
    const now = Date.now();
    if (now - lastTrackClickTime.current < 300) return;
    lastTrackClickTime.current = now;

    if (partyCodeRef.current && !isPartyHostRef.current) {
      if (partyClient.djDemocracy) {
        partyClient.syncQueue(tracks, 0);
        partyClient.broadcastPlay(tracks[0], 0);
      } else {
        showPartyToast('Host locked controls • DJ Democracy is off', 'warning');
      }
      return;
    }

    engine.setQueue(tracks, 0);
    if (partyCodeRef.current && isPartyHostRef.current) {
      setTimeout(() => {
        partyClient.syncQueue(tracks, 0);
      }, 300);
    }
  }, [showPartyToast]);

  const handleSelectSearchResult = useCallback(async (result: SearchResult, results?: SearchResult[]) => {
    const seq = ++searchSelectSeq.current;
    updateState({ isBuffering: true });
    try {
      const list = results && results.length ? results : [result];
      const tracks = await Promise.all(list.map(r => buildTrack(r, playerState.quality)));
      const idx = Math.max(0, list.findIndex(r => r.id === result.id));
      if (seq !== searchSelectSeq.current) return;
      engine.setQueue(tracks, idx);
    } catch (err) {
      if (seq === searchSelectSeq.current) {
        console.error('[Apple Music] Failed to load track:', err);
        updateState({ isBuffering: false });
      }
    }
  }, [playerState.quality, updateState]);

  // ---- Desktop / Web Browser Keyboard Integration --------------------------
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // 1. If typing inside any input, textarea, or contentEditable:
      const activeEl = document.activeElement as HTMLElement | null;
      const isInput = activeEl && (
        activeEl.tagName === 'INPUT' ||
        activeEl.tagName === 'TEXTAREA' ||
        activeEl.isContentEditable
      );

      // Escape key handling
      if (e.key === 'Escape') {
        if (isInput) {
          activeEl.blur();
          return;
        }
        if (dismissTopOverlay()) {
          e.preventDefault();
        } else if (fullscreen) {
          setFullscreen(false);
          e.preventDefault();
        }
        return;
      }

      // If user is focused on an input element, NEVER hijack any keys!
      if (isInput) {
        return;
      }

      // If Party modal is active, let Party modal handle 0-9 and Backspace
      if (showParty) {
        return;
      }

      // Desktop Media Shortcuts
      switch (e.code) {
        case 'Space': {
          e.preventDefault();
          hapticLight();
          if (playerState.isPlaying) {
            handlePause();
          } else {
            handlePlay();
          }
          break;
        }

        case 'ArrowLeft': {
          e.preventDefault();
          hapticLight();
          const step = e.shiftKey ? 15 : 5;
          const dur = playerState.currentTrack?.duration || 0;
          if (dur > 0) {
            const cur = playerState.progress * dur;
            const target = Math.max(0, cur - step);
            handleSeek(target / dur);
          }
          break;
        }

        case 'ArrowRight': {
          e.preventDefault();
          hapticLight();
          const step = e.shiftKey ? 15 : 5;
          const dur = playerState.currentTrack?.duration || 0;
          if (dur > 0) {
            const cur = playerState.progress * dur;
            const target = Math.min(dur, cur + step);
            handleSeek(target / dur);
          }
          break;
        }

        case 'ArrowUp': {
          e.preventDefault();
          hapticLight();
          const nextVol = Math.min(1, Math.round((playerState.volume + 0.05) * 100) / 100);
          engine.setVolume(nextVol);
          updateState({ volume: nextVol });
          break;
        }

        case 'ArrowDown': {
          e.preventDefault();
          hapticLight();
          const nextVol = Math.max(0, Math.round((playerState.volume - 0.05) * 100) / 100);
          engine.setVolume(nextVol);
          updateState({ volume: nextVol });
          break;
        }

        case 'KeyM': {
          e.preventDefault();
          hapticSelection();
          engine.toggleMute();
          updateState({ isMuted: !playerState.isMuted });
          break;
        }

        case 'KeyF': {
          e.preventDefault();
          hapticSelection();
          setFullscreen((prev) => !prev);
          break;
        }

        case 'KeyN': {
          e.preventDefault();
          hapticLight();
          handleNextTrack();
          break;
        }

        case 'KeyP': {
          e.preventDefault();
          hapticLight();
          handlePrevTrack();
          break;
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    dismissTopOverlay,
    fullscreen,
    handleSeek,
    handlePlay,
    handlePause,
    handleNextTrack,
    handlePrevTrack,
    playerState.currentTrack?.duration,
    playerState.isPlaying,
    playerState.isMuted,
    playerState.progress,
    playerState.volume,
    showParty,
    updateState,
  ]);

  // ---- Quality change -------------------------------------------------------
  const handleQualitySelect = useCallback((quality: AudioQuality, hz?: 48000 | 96000 | 192000) => {
    engine.setQuality(quality);
    if (hz) engine.setLosslessHz(hz);
    updateState({ quality, losslessHz: hz ?? playerState.losslessHz });
    setShowQuality(false);
  }, [playerState.losslessHz, updateState]);

  // ---- Party Mode ----------------------------------------------------------

  // Shared event handler builder used by both host and guest
  const makePartyEventHandler = useCallback((role: 'host' | 'guest') => (event: { type: string; [key: string]: any }) => {
    if (event.type === 'connection_state') {
      setPartyConnectionState(event.state as PartyConnectionState);
      return;
    }
    if (event.type === 'room_state') {
      setPartyPeers((event.room?.peers ?? []).filter((p: PartyPeer) => !p.isHost));
      if (event.room?.djDemocracy !== undefined) {
        partyClient.djDemocracy = event.room.djDemocracy;
      }
      if (Array.isArray(event.room?.queue) && event.room.queue.length > 0) {
        engine.queue = [...event.room.queue];
        if (event.room.currentTrackIndex !== undefined) {
          engine.queueIndex = event.room.currentTrackIndex;
        }
      }
      if (role === 'guest' && event.room?.playback?.isPlaying && event.room?.currentTrack) {
        const pb = event.room.playback;
        const tr = event.room.currentTrack;
        const elapsedSec = Math.max(0, (partyClient.serverNow() - (pb.anchorServerTime || partyClient.serverNow())) / 1000);
        const safePos = (pb.position || 0) + elapsedSec;
        const sched = partyClient.serverNow() + 250;
        partyClient.suppressNextBroadcast = true;
        engine.loadTrack(tr, false).then(() => {
          engine.syncPlay(sched, safePos, () => partyClient.serverNow());
          partyClient.startEngineDriftCorrection(engine, sched, safePos);
        });
      } else if (role === 'guest' && event.room?.currentTrack) {
        partyClient.suppressNextBroadcast = true;
        engine.loadTrack(event.room.currentTrack, false);
      }
    } else if (event.type === 'peer_joined' && event.peer) {
      setPartyPeers((prev) => [...prev.filter((p) => p.id !== event.peer.id), event.peer]);
    } else if (event.type === 'peer_left' && event.peerId) {
      setPartyPeers((prev) => prev.filter((p) => p.id !== event.peerId));
    } else if (event.type === 'peer_updated' && event.peer) {
      setPartyPeers((prev) => prev.map((p) => (p.id === event.peer.id ? { ...p, ...event.peer } : p)));
    } else if (event.type === 'dj_democracy_changed') {
      partyClient.djDemocracy = !!event.enabled;
      showPartyToast(event.enabled ? 'DJ Democracy Enabled: Guests can control playback' : 'DJ Democracy Disabled: Host-only control', 'info');
    } else if (event.type === 'queue_synced') {
      if (Array.isArray(event.queue)) {
        engine.queue = [...event.queue];
        if (event.currentTrackIndex !== undefined) {
          engine.queueIndex = event.currentTrackIndex;
        }
      }
    } else if (event.type === 'track_changed' && event.track) {
      const scheduledAt = event.scheduledAt || (partyClient.serverNow() + 250);
      const position = event.position || 0;
      if (event.queueIndex !== undefined) {
        engine.queueIndex = event.queueIndex;
      }
      partyClient.suppressNextBroadcast = true;
      if (engine.currentTrack?.id === event.track.id) {
        engine.syncPlay(scheduledAt, position, () => partyClient.serverNow());
        partyClient.startEngineDriftCorrection(engine, scheduledAt, position);
      } else {
        engine.loadTrack(event.track, false).then(() => {
          engine.syncPlay(scheduledAt, position, () => partyClient.serverNow());
          partyClient.startEngineDriftCorrection(engine, scheduledAt, position);
        });
      }
    } else if (event.type === 'error') {
      if (event.code === 'ROOM_NOT_FOUND') {
        showPartyToast(event.message || 'Party room not found', 'error');
        setPartyCode('');
        setIsPartyHost(false);
        engine.isPartyGuest = false;
        setPartyConnectionState('idle');
      } else if (event.code === 'DJ_DEMOCRACY_DISABLED') {
        showPartyToast(event.message || 'Only host can control playback', 'warning');
      } else {
        showPartyToast(event.message || 'Party connection error', 'error');
      }
    }

    // Respond to playback commands with atomic clock alignment (guests, or host under DJ Democracy)
    const canControl = role === 'guest' || (role === 'host' && partyClient.djDemocracy);
    if (canControl) {
      const targetTrack = event.track || engine.currentTrack;
      if ((event.type === 'play_scheduled' || event.type === 'broadcast_play') && targetTrack) {
        const scheduledAt = event.scheduledAt || (partyClient.serverNow() + 250);
        const position = event.position !== undefined ? event.position : engine.currentTime;
        partyClient.suppressNextBroadcast = true;
        if (engine.currentTrack?.id === targetTrack.id) {
          engine.syncPlay(scheduledAt, position, () => partyClient.serverNow());
          partyClient.startEngineDriftCorrection(engine, scheduledAt, position);
        } else {
          engine.loadTrack(targetTrack, false).then(() => {
            engine.syncPlay(scheduledAt, position, () => partyClient.serverNow());
            partyClient.startEngineDriftCorrection(engine, scheduledAt, position);
          });
        }
      } else if (event.type === 'pause' || event.type === 'broadcast_pause') {
        partyClient.suppressNextBroadcast = true;
        engine.pause();
        partyClient.stopDriftCorrection();
      } else if ((event.type === 'seek' || event.type === 'broadcast_seek') && event.position !== undefined) {
        partyClient.suppressNextBroadcast = true;
        engine.seek(event.position / (playerState.currentTrack?.duration || 1));
      } else if ((event.type === 'queue_update' || event.type === 'broadcast_queue') && event.track) {
        engine.addToQueue(event.track);
      }
    }
  }, [playerState.currentTrack?.duration, showPartyToast]);

  const handleStartHost = useCallback(async () => {
    const code = String(Math.floor(100000 + Math.random() * 900000));
    setPartyCode(code);
    setIsPartyHost(true);
    setPartyConnectionState('connecting');
    engine.isPartyGuest = false;

    try {
      await mediaNotificationService.startPartyServer();
    } catch (e) {
      console.warn('[Party] Could not start party server:', e);
    }

    // Host connects locally via loopback 127.0.0.1 since the embedded server
    // runs in the same process/device. Guests connect via detected LAN IP.
    partyClient.connect('127.0.0.1', 'host', code, makePartyEventHandler('host'));

    // Host syncs its current queue and track immediately to room
    setTimeout(() => {
      if (engine.queue.length > 0) {
        partyClient.syncQueue(engine.queue, engine.queueIndex);
      }
      if (engine.currentTrack) {
        partyClient.broadcastPlay(engine.currentTrack!, engine.currentTime);
      }
    }, 400);
  }, [makePartyEventHandler]);

  const handleJoinRoom = useCallback((code: string, ip?: string) => {
    setPartyCode(code);
    setIsPartyHost(false);
    setPartyConnectionState('connecting');
    engine.isPartyGuest = true;

    // Use the explicitly provided IP (from QR scan / keypad entry)
    // Don't fall back to window.location.hostname on Capacitor — it's localhost
    const targetHost = ip || '';

    partyClient.connect(targetHost, 'guest', code, makePartyEventHandler('guest'));
  }, [makePartyEventHandler]);

  // Auto-join room if ?party=CODE exists in URL (e.g. from scanned QR code)
  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const party = params.get('party');
      // Also pick up host IP if embedded: ?party=CODE&host=IP
      const hostFromUrl = params.get('host') || '';
      if (party && /^\d{6}$/.test(party)) {
        setShowParty(true);
        handleJoinRoom(party, hostFromUrl || undefined);
      }
    } catch (_) {}
  }, [handleJoinRoom]);

  // Auto-start embedded LAN party server on launch
  useEffect(() => {
    mediaNotificationService.startPartyServer().catch(() => {});
  }, []);


  return (
    <div className="flex h-screen h-[100dvh] w-full max-w-full overflow-hidden bg-black text-white selection:bg-[#FA2D48]/30">
      {/* ========================================================= */}
      {/* 1. macOS APPLE MUSIC DESKTOP SIDEBAR */}
      {/* ========================================================= */}
      <aside className="hidden lg:flex flex-col w-64 bg-[#0D0D10] border-r border-white/[0.08] p-5 flex-shrink-0 select-none justify-between">
        <div className="space-y-6">
          {/* Brand Header */}
          <div className="flex items-center justify-between pb-2">
            <VeenaLogo size="md" />
            <div className="flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-white/[0.06] border border-white/10 text-[10px] font-mono tracking-widest text-white/50 uppercase">
              Hi-Res
            </div>
          </div>

          {/* Core Navigation Items (Ultra-clean, No filler) */}
          <div className="space-y-1">
            <p className="px-3 text-[10px] font-bold text-white/40 tracking-wider uppercase mb-2">
              Menu
            </p>
            {[
              { id: 'home', label: 'Listen Now', icon: <PlayCircle size={17} /> },
              { id: 'browse', label: 'Browse', icon: <Compass size={17} /> },
              { id: 'library', label: 'Library', icon: <FolderHeart size={17} /> },
              { id: 'search', label: 'Search', icon: <Search size={17} /> },
            ].map((item) => {
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => {
                    hapticSelection();
                    setActiveTab(item.id as NavTab);
                  }}
                  className={cn(
                    'w-full flex items-center gap-3 px-3 py-2.5 rounded-xl font-semibold transition-all text-left text-xs',
                    isActive
                      ? 'bg-[#FA2D48] text-white shadow-[0_2px_12px_rgba(250,45,72,0.35)]'
                      : 'text-white/60 hover:text-white hover:bg-white/[0.06]'
                  )}
                >
                  {item.icon}
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Footer: User Profile & Quick Tools */}
        <div className="space-y-3 pt-4 border-t border-white/[0.08]">
          {/* Profile Card */}
          <button
            onClick={() => {
              hapticSelection();
              setShowProfile(true);
            }}
            className="w-full flex items-center gap-2.5 p-2 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/10 transition-all text-left active:scale-[0.98]"
          >
            <div className="w-8 h-8 rounded-full bg-white/[0.08] border border-white/20 flex items-center justify-center flex-shrink-0">
              <AvatarIcon id={userAvatar} size={16} />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-white text-xs font-bold truncate">
                {localStorage.getItem('veena_party_user_name') || 'Listener'}
              </p>
              <p className="text-white/40 text-[10px] font-mono truncate">Profile & Settings</p>
            </div>
          </button>

          {/* Action Quick Tools */}
          <div className="grid grid-cols-3 gap-1.5">
            <button
              onClick={() => {
                hapticSelection();
                setShowParty(true);
              }}
              className="flex flex-col items-center justify-center py-2 px-1 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/10 text-white/70 hover:text-white transition-all text-[10px] font-semibold gap-1"
              title="Veena Sync Party Mode"
            >
              <Radio size={14} className="text-[#FA2D48]" />
              <span>Sync</span>
            </button>
            <button
              onClick={() => {
                hapticSelection();
                setShowEqualizer(true);
              }}
              className="flex flex-col items-center justify-center py-2 px-1 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/10 text-white/70 hover:text-white transition-all text-[10px] font-semibold gap-1"
              title="Equalizer"
            >
              <SlidersHorizontal size={14} />
              <span>EQ</span>
            </button>
            <button
              onClick={() => {
                hapticSelection();
                setShowQuality(true);
              }}
              className="flex flex-col items-center justify-center py-2 px-1 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/10 text-white/70 hover:text-white transition-all text-[10px] font-semibold gap-1"
              title="Lossless Audio Quality"
            >
              <Zap size={14} className="text-amber-400" />
              <span>Audio</span>
            </button>
          </div>

          <p className="text-center text-[9px] font-mono tracking-wider text-white/25 uppercase pt-1">
            Curated At Horizon Flare India
          </p>
        </div>
      </aside>

      {/* ========================================================= */}
      {/* 2. MAIN APPLICATION CONTENT VIEW */}
      {/* ========================================================= */}
      <div className="flex-1 flex flex-col min-w-0 h-full relative overflow-hidden bg-black">
        {/* Mobile / Compact Top Bar */}
        <header
          className="flex lg:hidden items-center justify-between px-3 sm:px-5 py-2.5 sm:py-3 short-land:py-1.5 bg-black/40 backdrop-blur-2xl sticky top-0 z-30"
          style={{
            paddingTop: 'max(0.625rem, env(safe-area-inset-top, 0px))',
            paddingLeft: 'max(0.75rem, env(safe-area-inset-left, 0px))',
            paddingRight: 'max(0.75rem, env(safe-area-inset-right, 0px))',
          }}
        >
          <VeenaLogo size="sm" />

          <div className="flex items-center gap-2">
            <button
              onClick={() => {
                hapticSelection();
                setShowParty(true);
              }}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/[0.08] backdrop-blur-2xl border border-white/25 text-white shadow-[0_6px_20px_rgba(0,0,0,0.5),inset_0_1px_1.5px_rgba(255,255,255,0.45),inset_0_-1px_1px_rgba(255,255,255,0.1)] active:scale-95 transition-all"
              aria-label="Veena Sync"
            >
              <Radio size={13} className="text-[#FA2D48] animate-pulse" />
              <span className="text-xs font-semibold">Sync</span>
            </button>
            <button
              onClick={() => {
                hapticSelection();
                setShowEqualizer(true);
              }}
              className="w-8 h-8 rounded-full bg-white/[0.08] backdrop-blur-2xl border border-white/25 flex items-center justify-center text-white/90 active:text-white shadow-[0_6px_20px_rgba(0,0,0,0.5),inset_0_1px_1.5px_rgba(255,255,255,0.45),inset_0_-1px_1px_rgba(255,255,255,0.1)] active:scale-95 transition-all"
              aria-label="Graphic Equalizer"
            >
              <SlidersHorizontal size={14} />
            </button>
            <button
              onClick={() => {
                hapticSelection();
                setShowProfile(true);
              }}
              className="w-8 h-8 rounded-full bg-white/[0.08] backdrop-blur-2xl border border-white/25 flex items-center justify-center text-white/90 hover:text-white shadow-[0_6px_20px_rgba(0,0,0,0.5),inset_0_1px_1.5px_rgba(255,255,255,0.45),inset_0_-1px_1px_rgba(255,255,255,0.1)] active:scale-95 transition-all flex-shrink-0"
              aria-label="Settings & Profile"
              title="Settings"
            >
              <Settings size={15} />
            </button>
          </div>
        </header>

        {/* Dynamic Route Content */}
        <main className="flex-1 min-h-0 relative overflow-hidden">
          {activeTab === 'home' && (
            <MemoHomeExplore
              onPlayTrack={handlePlaySingleTrack}
              onPlayAlbum={handlePlayAlbum}
              onNavigateTab={(tab) => {
                if (tab === 'vault' || tab === 'radio') {
                  setActiveTab('home');
                } else {
                  setActiveTab(tab as NavTab);
                }
              }}
              currentTrackId={playerState.currentTrack?.id}
              isPlaying={playerState.isPlaying}
              onAddToQueue={async (track) => {
                try {
                  if (engine.queue.some(t => t.id === track.id)) return;
                  engine.appendToQueue(track);
                  showPartyToast('Added to queue', 'info');
                } catch (e) { console.error(e); }
              }}
              onAddToLiked={async (track) => {
                try {
                  const liked = await toggleLikeTrack(track);
                  showPartyToast(liked ? 'Added to Liked Songs' : 'Removed from Liked Songs', 'info');
                } catch (e) { console.error(e); }
              }}
            />
          )}

          {activeTab === 'browse' && (
            <MemoBrowseView
              onPlayTrack={handlePlaySingleTrack}
              onPlayAlbum={handlePlayAlbum}
              onOpenVault={() => setActiveTab('home')}
            />
          )}

          {activeTab === 'search' && (
            <MemoSearchExplore
              quality={playerState.quality}
              onSelectTrack={handleSelectSearchResult}
              onAddToQueue={async (result) => {
                try {
                  if (engine.queue.some(t => t.id === result.id)) {
                    const idx = engine.queue.findIndex(t => t.id === result.id);
                    if (idx >= 0) engine.removeFromQueue(idx);
                    showPartyToast('Removed from queue', 'info');
                    return;
                  }
                  const t = await buildTrack(result, playerState.quality);
                  engine.appendToQueue(t);
                  showPartyToast('Added to queue', 'info');
                } catch (e) { console.error(e); }
              }}
              onPlayNext={async (result) => {
                try {
                  const t = await buildTrack(result, playerState.quality);
                  engine.queue.splice(engine.queueIndex + 1, 0, t);
                } catch (e) { console.error(e); }
              }}
              onAddToLiked={async (result) => {
                try {
                  const t = await buildTrack(result, playerState.quality);
                  const liked = await toggleLikeTrack(t);
                  showPartyToast(liked ? 'Added to Liked Songs' : 'Removed from Liked Songs', 'info');
                } catch (e) { console.error(e); }
              }}
              className="h-full"
            />
          )}

          {activeTab === 'library' && (
            <MemoPlaylistView
              onPlayTracks={handlePlayAlbum}
              className="h-full"
            />
          )}

          {activeTab === 'persona' && (
            <MemoPersonaRadar
              onPlayTracks={handlePlayAlbum}
              className="h-full"
            />
          )}
        </main>

        {/* ========================================================= */}
        {/* 3. MOBILE APPLE MUSIC 4-TAB DOCK (Liquid Glass) */}
        {/* ========================================================= */}
        <nav
          className="flex lg:hidden z-50 fixed bottom-0 left-0 right-0 bg-[#0B0B0E]/80 backdrop-blur-3xl px-1 sm:px-3 border-t border-white/[0.12] shadow-[0_-8px_32px_rgba(0,0,0,0.6),inset_0_1px_1px_rgba(255,255,255,0.2)] short-land:max-h-[48px]"
          style={{
            height: 'calc(3.75rem + env(safe-area-inset-bottom, 0px))',
            paddingBottom: 'env(safe-area-inset-bottom, 0px)',
            paddingLeft: 'max(0.5rem, env(safe-area-inset-left, 0px))',
            paddingRight: 'max(0.5rem, env(safe-area-inset-right, 0px))',
          }}
        >
          {[
            { id: 'home', label: 'Listen Now', icon: <PlayCircle size={20} /> },
            { id: 'browse', label: 'Browse', icon: <Compass size={20} /> },
            { id: 'library', label: 'Library', icon: <FolderHeart size={20} /> },
            { id: 'search', label: 'Search', icon: <Search size={20} /> },
          ].map(tab => {
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => {
                  hapticSelection();
                  setActiveTab(tab.id as NavTab);
                }}
                className={cn(
                  'flex-1 min-w-0 flex flex-col items-center justify-center gap-0.5 py-1 px-0.5 transition-all bg-transparent border-0 select-none',
                  isActive ? 'text-[#FA2D48]' : 'text-white/40 hover:text-white/70'
                )}
              >
                <div className={cn('transition-all duration-200', isActive && 'scale-110 drop-shadow-[0_2px_8px_rgba(250,45,72,0.4)]')}>
                  {tab.icon}
                </div>
                <span className={cn('text-[9px] sm:text-[10px] tracking-tight whitespace-nowrap leading-tight transition-all', isActive ? 'font-bold text-[#FA2D48]' : 'font-medium')}>
                  {tab.label}
                </span>
              </button>
            );
          })}
        </nav>
      </div>

      {/* ========================================================= */}
      {/* 4. APPLE MUSIC MINI PLAYER DOCK */}
      {/* ========================================================= */}
      <PlayerDock
        state={playerState}
        onPlay={handlePlay}
        onPause={handlePause}
        onNext={handleNextTrack}
        onPrev={handlePrevTrack}
        onSeek={handleSeek}
        onVolumeChange={(v) => { engine.setVolume(v); updateState({ volume: v }); }}
        onToggleMute={() => { engine.toggleMute(); updateState({ isMuted: !playerState.isMuted }); }}
        onToggleShuffle={() => { engine.toggleShuffle(); updateState({ shuffle: !playerState.shuffle }); }}
        onCycleRepeat={() => { engine.cycleRepeat(); updateState({ repeat: engine.repeat }); }}
        onExpandPlayer={() => setFullscreen(true)}
        onOpenQueue={() => setShowQueue(true)}
        onOpenQuality={() => setShowQuality(true)}
      />

      {/* ========================================================= */}
      {/* 5. FULLSCREEN NOW PLAYING SHEET */}
      {/* ========================================================= */}
      {fullscreen && (
        <FullscreenPlayer
          state={playerState}
          analyser={analyser}
          lyrics={lyrics}
          isLiked={playerState.currentTrack ? likedIds.has(playerState.currentTrack.id) : false}
          onClose={() => setFullscreen(false)}
          onPlay={handlePlay}
          onPause={handlePause}
          onNext={handleNextTrack}
          onPrev={handlePrevTrack}
          onSeek={handleSeek}
          onVolumeChange={(v) => { engine.setVolume(v); updateState({ volume: v }); }}
          onToggleMute={() => { engine.toggleMute(); updateState({ isMuted: !playerState.isMuted }); }}
          onToggleShuffle={() => { engine.toggleShuffle(); updateState({ shuffle: !playerState.shuffle }); }}
          onCycleRepeat={() => { engine.cycleRepeat(); updateState({ repeat: engine.repeat }); }}
          onToggleLike={handleToggleLike}
          onOpenQueue={() => setShowQueue(true)}
          onOpenQuality={() => setShowQuality(true)}
          onOpenEqualizer={() => setShowEqualizer(true)}
          onOpenParty={() => setShowParty(true)}
          onOpenSleepTimer={() => setShowSleepTimer(true)}
          onOpenAddToPlaylist={() => setShowAddToPlaylist(true)}
          onOpenStandBy={() => {
            setStandByDismissed(false);
            setManualStandBy(true);
            mediaNotificationService.setScreenOrientation('landscape');
          }}
          onDownloadTrack={handleDownloadCurrent}
          isDownloaded={isCurrentDownloaded}
          downloadProgress={downloadProgress}
        />
      )}

      {/* ========================================================= */}
      {/* 6. MODALS */}
      {/* ========================================================= */}
      {showQuality && (
        <QualitySelectorModal
          currentQuality={playerState.quality}
          currentLosslessHz={playerState.losslessHz}
          onSelect={handleQualitySelect}
          onClose={() => setShowQuality(false)}
        />
      )}

      {showEqualizer && (
        <EqualizerModal onClose={() => setShowEqualizer(false)} />
      )}

      {showSleepTimer && (
        <SleepTimerModal onClose={() => setShowSleepTimer(false)} />
      )}

      {showAddToPlaylist && (
        <AddToPlaylistModal
          track={playerState.currentTrack}
          onClose={() => setShowAddToPlaylist(false)}
        />
      )}

      {showParty && (
        <PartyModeModal
          isHost={isPartyHost}
          roomCode={partyCode}
          peers={partyPeers}
          connectionState={partyConnectionState}
          currentTrack={playerState.currentTrack}
          isPlaying={playerState.isPlaying}
          onStartHost={handleStartHost}
          onJoinRoom={handleJoinRoom}
          onStopParty={() => {
            partyClient.disconnect();
            setPartyCode('');
            setIsPartyHost(false);
            setPartyPeers([]);
            setPartyConnectionState('idle');
            mediaNotificationService.stopPartyServer().catch(() => {});
          }}
          onClose={() => setShowParty(false)}
          lagMs={partyClient.lagMs}
          driftMs={partyClient.driftMs}
        />
      )}

      {showProfile && (
        <ProfileModal
          onClose={() => setShowProfile(false)}
          onAvatarChange={setUserAvatarState}
          onOpenStandBy={() => {
            setStandByDismissed(false);
            setManualStandBy(true);
            mediaNotificationService.setScreenOrientation('landscape');
          }}
          onRestoreComplete={() => {
            setShowProfile(false);
          }}
        />
      )}

      {isStandByActive && (
        <StandByDock
          playerState={playerState}
          isPartyActive={!!partyCode}
          isPartyHost={isPartyHost}
          partyCode={partyCode}
          lagMs={partyClient.lagMs}
          onPlay={handlePlay}
          onPause={handlePause}
          onNext={handleNextTrack}
          onPrev={handlePrevTrack}
          onSeek={handleSeek}
          onToggleLike={handleToggleLike}
          isLiked={playerState.currentTrack ? likedIds.has(playerState.currentTrack.id) : false}
          onClose={() => {
            setStandByDismissed(true);
            if (manualStandBy) {
              setManualStandBy(false);
              mediaNotificationService.setScreenOrientation('portrait');
              setTimeout(() => {
                mediaNotificationService.setScreenOrientation('unspecified');
              }, 350);
            }
          }}
        />
      )}

      {showQueue && (
        <QueueDrawer
          queue={engine.queue}
          queueIndex={engine.queueIndex}
          onSelectTrack={(i) => {
            if (partyCodeRef.current && !isPartyHostRef.current && !partyClient.djDemocracy) {
              showPartyToast('Host locked controls • DJ Democracy is off', 'warning');
              return;
            }
            engine.queueIndex = i;
            engine.loadTrack(engine.queue[i], true);
            if (partyCodeRef.current && (isPartyHostRef.current || partyClient.djDemocracy)) {
              partyClient.broadcastPlay(engine.queue[i], 0);
            }
          }}
          onRemoveTrack={(i) => {
            if (partyCodeRef.current && !isPartyHostRef.current && !partyClient.djDemocracy) {
              showPartyToast('Host locked controls • DJ Democracy is off', 'warning');
              return;
            }
            engine.removeFromQueue(i);
            updateState({ queue: [...engine.queue] });
            if (partyCodeRef.current && (isPartyHostRef.current || partyClient.djDemocracy)) {
              partyClient.syncQueue(engine.queue, engine.queueIndex);
            }
          }}
          onMoveTrack={(from, to) => {
            if (from === to) return;
            if (partyCodeRef.current && !isPartyHostRef.current && !partyClient.djDemocracy) {
              showPartyToast('Host locked controls • DJ Democracy is off', 'warning');
              return;
            }
            const currentTrack = engine.queue[engine.queueIndex];
            const item = engine.queue.splice(from, 1)[0];
            engine.queue.splice(to, 0, item);
            if (currentTrack) {
              const newIndex = engine.queue.findIndex(t => t.id === currentTrack.id);
              if (newIndex !== -1) {
                engine.queueIndex = newIndex;
              }
            }
            updateState({ queue: [...engine.queue] });
            if (partyCodeRef.current && (isPartyHostRef.current || partyClient.djDemocracy)) {
              partyClient.syncQueue(engine.queue, engine.queueIndex);
            }
          }}
          onClearQueue={() => {
            if (partyCodeRef.current && !isPartyHostRef.current && !partyClient.djDemocracy) {
              showPartyToast('Host locked controls • DJ Democracy is off', 'warning');
              return;
            }
            engine.queue = [];
            updateState({ queue: [] });
            if (partyCodeRef.current && (isPartyHostRef.current || partyClient.djDemocracy)) {
              partyClient.syncQueue([], 0);
            }
          }}
          onSaveAsPlaylist={async () => {
            if (engine.queue.length === 0) return false;
            if (savedQueuePlaylistId) {
              await deletePlaylist(savedQueuePlaylistId);
              setSavedQueuePlaylistId(null);
              hapticLight();
              return false;
            } else {
              const now = new Date();
              const dateStr = now.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
              const timeStr = now.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
              const newPlId = 'pl_queue_' + Date.now();
              const newPl: Playlist = {
                id: newPlId,
                title: `Queue (${dateStr} ${timeStr})`,
                description: `${engine.queue.length} tracks saved from playback queue`,
                artworkUrl: engine.queue[0]?.artworkUrl || 'https://images.unsplash.com/photo-1511671782779-c97d3d27a1d4?w=500&fit=crop&q=80',
                tracks: [...engine.queue],
                createdAt: Date.now(),
                updatedAt: Date.now(),
              };
              await savePlaylist(newPl);
              setSavedQueuePlaylistId(newPlId);
              hapticSuccess();
              return true;
            }
          }}
          isSavedPlaylist={!!savedQueuePlaylistId}
          likedTrackIds={likedIds}
          onToggleLikeTrack={handleToggleLikeTrack}
          onClose={() => setShowQueue(false)}
        />
      )}

      {/* Floating Dynamic Island Toast for Party & System Announcements */}
      {typeof document !== 'undefined' && partyToast && createPortal(
        <div className="fixed top-8 left-1/2 -translate-x-1/2 z-[9999] flex items-center gap-2.5 px-4 py-2 rounded-full bg-[#121218]/95 backdrop-blur-3xl border border-white/20 shadow-[0_16px_40px_rgba(0,0,0,0.9),inset_0_1px_1px_rgba(255,255,255,0.25)] animate-in fade-in slide-in-from-top-4 duration-250 pointer-events-none max-w-[90vw]">
          {partyToast.type === 'error' ? (
            <div className="w-5 h-5 rounded-full bg-rose-500/20 border border-rose-500/30 flex items-center justify-center text-rose-400 flex-shrink-0">
              <AlertCircle size={12} strokeWidth={2.2} />
            </div>
          ) : partyToast.type === 'warning' ? (
            <div className="w-5 h-5 rounded-full bg-amber-500/20 border border-amber-500/30 flex items-center justify-center text-amber-300 flex-shrink-0">
              <ShieldAlert size={12} strokeWidth={2.2} />
            </div>
          ) : (
            <div className="w-5 h-5 rounded-full bg-emerald-500/20 border border-emerald-500/30 flex items-center justify-center text-emerald-300 flex-shrink-0">
              <Radio size={12} strokeWidth={2.2} />
            </div>
          )}
          <span className="text-xs font-medium text-white tracking-tight truncate">
            {partyToast.text}
          </span>
        </div>,
        document.body
      )}

      {/* Launch Loading Screen */}
      {isLoadingLaunch && (
        <LoadingScreen onLoaded={() => setIsLoadingLaunch(false)} />
      )}
    </div>
  );
}
