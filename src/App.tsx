import {tune} from './services/assistant/sound';
import {filmAudio} from '@/services/assistant/filmAudio';
import {askFlare as rankFilmAudio} from '@/services/assistant/flare';
import {searchInnerTube as searchFilmVideos} from '@/services/musicApi';
import {songName} from '@/services/assistant/songName';
import HandsFree from './components/HandsFree';
import {artistName as canonicalArtist} from './services/assistant/artist';
import {musicSession,allowVersion,titleKey} from './services/assistant/musicSession';
import {rankDiscovery} from './services/musicRelevance';
import {buildPersonalizedHomeFeed,loadListeningTaste} from './services/recommendationEngine';
import {findMood} from './services/assistant/mood';
import {LIVE_RADIO_STATIONS} from './services/musicApi';
import {saavnSearchSongs,saavnGetPlaylistDetails,saavnSearchPlaylists} from './services/saavnApi';
import {getRecentlyPlayed} from './services/recommendationEngine';
import {type AssistantAction} from './services/assistantCommand';
import {onRepeat} from './services/onRepeat';
import { radioIntent, selectRadio } from './services/radioRanking';
import { recordingAliases, sameRecording } from '@/services/recordingIdentity';
import { Capacitor } from '@capacitor/core';
import { isLiveRadioTrack } from '@/types/music';
import React, { useState, useEffect, useCallback, useRef, lazy, Suspense } from 'react';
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
import PlayerDock from '@/components/PlayerDock';
import LoadingScreen from '@/components/LoadingScreen';
import CollectionDetailModal from '@/components/CollectionDetailModal';
import { isAndroidTv } from '@/services/tvNavigation';
import type { BrowseTabId } from '@/components/BrowseView';
import AvatarIcon, { getUserAvatar } from '@/components/ui/AvatarIcon';
import { VEENA_DEFAULT_ARTWORK } from '@/services/saavnApi';
import { checkForAppUpdate, nextUpdateDelay, type AppUpdateInfo } from '@/services/appUpdate';

const BrowseView = lazy(() => import('@/components/BrowseView'));
const SearchExplore = lazy(() => import('@/components/SearchExplore'));
const PlaylistView = lazy(() => import('@/components/PlaylistView'));
const FullscreenPlayer = lazy(() => import('@/components/FullscreenPlayer'));
const QualitySelectorModal = lazy(() => import('@/components/QualitySelectorModal'));
const PartyModeModal = lazy(() => import('@/components/PartyModeModal'));
const ProfileModal = lazy(() => import('@/components/ProfileModal'));
const StandByDock = lazy(() => import('@/components/StandByDock'));
const QueueDrawer = lazy(() => import('@/components/QueueDrawer'));
const EqualizerModal = lazy(() => import('@/components/EqualizerModal'));
const SleepTimerModal = lazy(() => import('@/components/SleepTimerModal'));
const AddToPlaylistModal = lazy(() => import('@/components/AddToPlaylistModal'));
const UpdateModal = lazy(() => import('@/components/UpdateModal'));

// Memoized views to avoid re-rendering entire screen during high-frequency audio playback
const MemoHomeExplore = React.memo(HomeExplore);

import { engine } from '@/services/audioEngine';
import { publishPlaybackProgress } from '@/services/playbackProgress';
import { buildTrack, searchAll, sessionRadio, buildSearchDedupKey, saavnGetLaunchData, type SearchResult } from '@/services/musicApi';
import { displayLines, lyricChoice, readDisplay, saveChoice, saveDisplay, type DisplayScript } from '@/services/lyricDisplay';
import { fetchLyricsForTrack } from '@/services/lyricsApi';
import { hapticSelection, hapticLight, hapticSuccess } from '@/services/haptics';
import { mediaNotificationService, NativeMediaNotification } from '@/services/mediaNotification';
import { partyClient, type PartyConnectionState } from '@/services/partySync';
import { vLock } from '@/services/vLock';
import {
  appendHistory, getHistory, getAllPlaylists, getAllOfflineTracks, getAllLikedTracks, getAllLikedTrackIds, toggleLikeTrack,
  downloadTrack, isTrackDownloaded, toggleDownloadTrack,
  subscribeToDownloads, savePlaylist, deletePlaylist, deduplicateQueuePlaylists,
} from '@/services/offlineStorage';
import { precacheAppImages } from '@/services/imageOfflineCache';
import { sleepTimerService } from '@/services/sleepTimer';
import { handleBackGesture, subscribeBackHandlerCount } from '@/services/backHandler';
import { LauncherShortcuts, readLauncherPosition, saveLauncherPosition, type LauncherShortcut } from '@/services/launcherShortcuts';
import { datedFilm, musicSource, movieSource, otherBySinger } from '@/services/assistant/artist';
import { cleanVoiceQuery, resolveVoiceSearchResults, type VoicePlayRequest } from '@/services/voicePlayResolver';
import type { PlayerState, Track, LyricLine, AudioQuality, PartyPeer, Playlist } from '@/types/music';

async function resolveMood(mood:string,quality:AudioQuality,artist?:string,signal?:AbortSignal) {
  return findMood(mood,artist,await loadListeningTaste(),{
    lists:(q,s)=>saavnSearchPlaylists(q,6,s),
    tracks:async (id,s)=>(await saavnGetPlaylistDetails(id,quality,s))?.tracks??[],
    songs:(q,s)=>saavnSearchSongs(q,quality,20,s),
    key:buildSearchDedupKey,
  },signal);
}

type NavTab = 'home' | 'browse' | 'library' | 'search';

function readSavedQuality(): AudioQuality {
  try {
    const q = localStorage.getItem('veena_audio_quality');
    if (q === 'low' || q === 'medium' || q === 'high' || q === 'lossless') return q;
    const raw = localStorage.getItem('veena_state');
    if (raw) {
      const s = JSON.parse(raw);
      if (s?.quality === 'low' || s?.quality === 'medium' || s?.quality === 'high' || s?.quality === 'lossless') {
        return s.quality;
      }
    }
  } catch (_) {}
  return 'lossless';
}

function readSavedLosslessHz(): 48000 | 96000 | 192000 {
  try {
    const hz = Number(localStorage.getItem('veena_lossless_hz'));
    if (hz === 48000 || hz === 96000 || hz === 192000) return hz;
  } catch (_) {}
  return 192000;
}

const DEFAULT_STATE: PlayerState = {
  currentTrack: null,
  queue: [],
  queueIndex: 0,
  isPlaying: false,
  progress: 0,
  volume: 0.85,
  isMuted: false,
  shuffle: false,
  repeat: 'none',
  quality: readSavedQuality(),
  losslessHz: readSavedLosslessHz(),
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
  const [artistTrack, setArtistTrack] = useState<Track | null>(null);
  const closeArtist = useCallback(() => setArtistTrack(null), []);
  const [showQuality, setShowQuality] = useState(false);
  const [showParty, setShowParty] = useState(false);
  const [showProfile, setShowProfile] = useState(false);
  const [availableUpdate, setAvailableUpdate] = useState<AppUpdateInfo | null>(null);
  const [showUpdateModal, setShowUpdateModal] = useState(false);
  const [userAvatar, setUserAvatarState] = useState(() => getUserAvatar());
  const [showQueue, setShowQueue] = useState(false);
  const [showEqualizer, setShowEqualizer] = useState(false);
  const [showSleepTimer, setShowSleepTimer] = useState(false);
  const [showAddToPlaylist, setShowAddToPlaylist] = useState(false);
  const [activeTab, setActiveTab] = useState<NavTab>('home');
  const [browseFilterState, setBrowseFilterState] = useState<{ filter: BrowseTabId; nonce: number } | null>(null);
  const [searchQueryState, setSearchQueryState] = useState<{ term: string; nonce: number } | null>(null);
  const [sourceLyrics, setLyrics] = useState<LyricLine[]>([]);
  const [lyricDisplay, setLyricDisplay] = useState<DisplayScript>(readDisplay);
  const [manualLyrics, setManualLyrics] = useState(false);
  const lyrics = React.useMemo(() => displayLines(sourceLyrics, lyricDisplay), [sourceLyrics, lyricDisplay]);
  const lyricsRequest = useRef<AbortController | null>(null);
  const [isLoadingLyrics, setIsLoadingLyrics] = useState(false);
  const loadTrackLyrics = useCallback((track: Track) => {
    lyricsRequest.current?.abort();
    if (isLiveRadioTrack(track)) {
      setIsLoadingLyrics(false);
      return;
    }
    const saved = lyricChoice(track.id);
    setManualLyrics(!!saved.lines);
    setLyricOffsetSec(saved.offset);
    setLyricDisplay(saved.lines ? saved.view ?? 'Original' : readDisplay());
    if (saved.lines) {
      setLyrics(saved.lines);
      setIsLoadingLyrics(false);
      return;
    }
    const request = new AbortController();
    lyricsRequest.current = request;
    setIsLoadingLyrics(true);
    fetchLyricsForTrack(track, request.signal).catch(() => []).then(lines => {
      if (request.signal.aborted || engine.currentTrack?.id !== track.id) return;
      setLyrics(lines);
      setIsLoadingLyrics(false);
    });
  }, []);
  const [lyricOffsetSec, setLyricOffsetSec] = useState(0);
  const [stashedMusicQueue, setStashedMusicQueue] = useState<{
    queue: Track[];
    queueIndex: number;
    positionSec: number;
  } | null>(null);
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
  const guestPersonalPauseRef = useRef(false);
  const partyEventSeqRef = useRef(0);
  const [searchNavigation, setSearchNavigation] = useState(0);
  const [playlistShortcutRequest, setPlaylistShortcutRequest] = useState(0);
  const [searchShortcutRequest, setSearchShortcutRequest] = useState(0);
  const [launcherShortcut, setLauncherShortcut] = useState<{ action: LauncherShortcut } | null>(null);
  const [voicePlayRequest, setVoicePlayRequest] = useState<VoicePlayRequest | null>(null);
  const voicePlaySeqRef = useRef(0);
  const [playbackRestored, setPlaybackRestored] = useState(false);
  const playedTrackId = useRef<string | null>(null);
  const handlePlayRef = useRef<() => void>(() => {});

  useEffect(() => {
    return () => {
      if (partyToastTimer.current) clearTimeout(partyToastTimer.current);
    };
  }, []);

  useEffect(() => {
    partyCodeRef.current = partyCode;
    isPartyHostRef.current = isPartyHost;
    engine.isPartyGuest = !!(partyCode && !isPartyHost);
    engine.setPartySyncMode(Boolean(partyCode));
    if (!partyCode) {
      guestPersonalPauseRef.current = false;
    }
  }, [partyCode, isPartyHost]);

  useEffect(() => {
    deduplicateQueuePlaylists().catch(() => {});
  }, []);

  // Automatic background release check — prompts cleanly with UpdateModal once per session when newer version exists
  useEffect(() => {
    let cancelled = false;
    let tid: number;
    let prompted = '';
    const check = async () => {
      window.clearTimeout(tid);
      if (document.hidden || cancelled) return;
      try {
        const info = await checkForAppUpdate();
        if (cancelled || document.hidden || info.status !== 'update_available' || prompted === info.latestVersion) return;
        setAvailableUpdate(info);
        prompted = info.latestVersion;
        try {
          if (sessionStorage.getItem('veena_update_deferred_ver') === prompted) return;
        } catch {}
        setShowUpdateModal(true);
      } finally {
        window.clearTimeout(tid);
        if (!cancelled && !document.hidden) tid = window.setTimeout(check, nextUpdateDelay() || 21600000);
      }
    };
    tid = window.setTimeout(check, 2200);
    document.addEventListener('visibilitychange', check);
    return () => {
      cancelled = true;
      window.clearTimeout(tid);
      document.removeEventListener('visibilitychange', check);
    };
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
  const [autoplayRadio, setAutoplayRadio] = useState(() => {
    try {
      return localStorage.getItem('veena_autoplay_radio') !== 'false';
    } catch {
      return true;
    }
  });
  const radioContext = useRef('');
  const engagedRadioTrack = useRef<Track | null>(null);
  const radioSeed = useRef<Track | null>(null);
  const [savedRadioKeys] = useState(() => {
    const read = (key: string) => {
      try {
        const saved = JSON.parse(localStorage.getItem(key) ?? '[]');
        if (Array.isArray(saved)) return new Set<string>(saved.filter(value => typeof value === 'string'));
      } catch {}
      return new Set<string>();
    };
    return {
      excluded: read('veena_radio_exclusions'),
      previousBatch: read('veena_radio_previous_batch'),
    };
  });
  const radioExcluded = useRef(savedRadioKeys.excluded);
  const previousRadioBatch = useRef(savedRadioKeys.previousBatch);
  const radioGeneration = useRef(0);
  const [autoplayLoading, setAutoplayLoading] = useState(false);
  const radioRequest = useRef<{ key: string; result: Promise<void> } | null>(null);
  const radioEnabled = useRef(autoplayRadio);
  radioEnabled.current = autoplayRadio;

  const excludeFromRadio = useCallback((tracks: Track[]) => {
    for (const track of tracks) {
      radioExcluded.current.add(track.id);
      radioExcluded.current.add(buildSearchDedupKey(track));
      for (const alias of recordingAliases(track)) radioExcluded.current.add(alias);
    }
    try { localStorage.setItem('veena_radio_exclusions', JSON.stringify([...radioExcluded.current])); } catch {}
  }, []);

  const resetRadioExclusions = useCallback(() => {
    radioExcluded.current = new Set();
    previousRadioBatch.current = new Set();
    radioGeneration.current++;
    radioRequest.current = null;
    setAutoplayLoading(false);
    try {
      localStorage.removeItem('veena_radio_exclusions');
      localStorage.removeItem('veena_radio_previous_batch');
    } catch {}
  }, []);

  useEffect(() => {
    const onAutoStandByChanged = (e: Event) => {
      const custom = e as CustomEvent<{ enabled: boolean }>;
      setAutoStandByEnabled(custom.detail?.enabled ?? true);
    };
    window.addEventListener('veena_auto_standby_changed', onAutoStandByChanged);

    // Handle widget / notification cold-start fullscreen & deep link intents
    if ((window as any).__veenaPendingFullscreen) {
      delete (window as any).__veenaPendingFullscreen;
      setFullscreen(true);
    }
    if (typeof window !== 'undefined' && (window.location.search.includes('open_fullscreen=true') || window.location.hash.includes('open_fullscreen=true'))) {
      setFullscreen(true);
    }
    const openFs = () => {
      delete (window as any).__veenaPendingFullscreen;
      setFullscreen(true);
    };
    window.addEventListener('veena:open_fullscreen', openFs);

    const runWidgetAction = (act?: string | null) => {
      if (!act) return;
      if (!engine.currentTrack && engine.queue.length === 0) return;
      delete (window as any).__veenaPendingWidgetAction;
      if (act === 'play' || act === 'pause' || act === 'next' || act === 'prev') {
        if (engine.onRemoteAction) {
          engine.onRemoteAction(act);
        } else if (act === 'play') {
          engine.play('local', false, true);
        } else if (act === 'pause') {
          engine.pause('local', true);
        } else if (act === 'next') {
          engine.next();
        } else if (act === 'prev') {
          engine.prev();
        }
      }
    };
    const onWidgetAction = (e: Event) => {
      const detail = (e as CustomEvent<string>).detail || (window as any).__veenaPendingWidgetAction;
      runWidgetAction(detail);
    };
    if ((window as any).__veenaPendingWidgetAction) {
      runWidgetAction((window as any).__veenaPendingWidgetAction);
    }
    window.addEventListener('veena:widget_action', onWidgetAction);

    let cleanedUp = false;
    let urlListenerSub: any = null;
    CapApp.addListener('appUrlOpen', (event) => {
      if (!event?.url) return;
      if (event.url.includes('open_fullscreen=true') || event.url.includes('fullscreen=true')) {
        setFullscreen(true);
      }
      try {
        const parsed = new URL(event.url);
        const party = parsed.searchParams.get('party');
        const hostIp = parsed.searchParams.get('ip') || parsed.searchParams.get('host') || '';
        const port = parsed.searchParams.get('port') || '';
        if (party && /^\d{6}$/.test(party)) {
          const targetHost = hostIp && port && !hostIp.includes(':') ? `${hostIp}:${port}` : hostIp;
          window.dispatchEvent(new CustomEvent('veena:join_party_url', { detail: { code: party, hostIp: targetHost || undefined } }));
          setShowParty(true);
        }
      } catch {}
    }).then(sub => {
      if (cleanedUp) {
        try { sub?.remove?.(); } catch {}
      } else {
        urlListenerSub = sub;
      }
    }).catch(() => {});

    let stateListenerSub: any = null;
    CapApp.addListener('appStateChange', ({ isActive }) => {
      if (isActive) window.dispatchEvent(new Event('veena:resume'));
      if (!isActive) {
        engine.saveState();
      }
    }).then(sub => {
      if (cleanedUp) {
        try { sub?.remove?.(); } catch {}
      } else {
        stateListenerSub = sub;
      }
    }).catch(() => {});

    return () => {
      cleanedUp = true;
      window.removeEventListener('veena_auto_standby_changed', onAutoStandByChanged);
      window.removeEventListener('veena:open_fullscreen', openFs);
      window.removeEventListener('veena:widget_action', onWidgetAction);
      if (urlListenerSub && typeof urlListenerSub.remove === 'function') {
        urlListenerSub.remove();
      }
      if (stateListenerSub && typeof stateListenerSub.remove === 'function') {
        stateListenerSub.remove();
      }
    };
  }, []);

  const [inputFocused, setInputFocused] = useState(false);
  const [sidebarDisplayName, setSidebarDisplayName] = useState(() => {
    try { return localStorage.getItem('veena_party_user_name') || 'Listener'; } catch { return 'Listener'; }
  });
  const [supportedSampleRates, setSupportedSampleRates] = useState<Record<48000 | 96000 | 192000, boolean>>({ 48000: true, 96000: true, 192000: true });

  useEffect(() => {
    let focusOutTimer: ReturnType<typeof setTimeout> | null = null;
    const onFocusIn = (e: FocusEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || (e.target as HTMLElement | null)?.isContentEditable) {
        setInputFocused(true);
      }
    };
    const onFocusOut = () => {
      if (focusOutTimer) clearTimeout(focusOutTimer);
      focusOutTimer = setTimeout(() => {
        const el = document.activeElement as HTMLElement | null;
        const tag = el?.tagName?.toLowerCase();
        setInputFocused(tag === 'input' || tag === 'textarea' || !!el?.isContentEditable);
      }, 60);
    };
    const syncName = () => {
      try { setSidebarDisplayName(localStorage.getItem('veena_party_user_name') || 'Listener'); } catch {}
    };
    window.addEventListener('focusin', onFocusIn);
    window.addEventListener('focusout', onFocusOut);
    window.addEventListener('veena_profile_name_changed', syncName);
    window.addEventListener('storage', syncName);
    return () => {
      if (focusOutTimer) clearTimeout(focusOutTimer);
      window.removeEventListener('focusin', onFocusIn);
      window.removeEventListener('focusout', onFocusOut);
      window.removeEventListener('veena_profile_name_changed', syncName);
      window.removeEventListener('storage', syncName);
    };
  }, []);

  useEffect(() => {
    if (showQuality) {
      setSupportedSampleRates(engine.getSampleRateSupport().supported);
    }
  }, [showQuality]);

  const standByOrientTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    let timeoutId: any = null;
    const prevLandRef = { current: false };
    const mql = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(orientation: landscape)')
      : null;

    const checkOrientation = () => {
      if (typeof window === 'undefined') return;
      if (isInputFocused()) return;

      const w = window.innerWidth;
      const h = window.innerHeight;
      // Trigger auto-StandBy strictly on compact phones in landscape (keep tablets & desktops on regular UI)
      const isPhoneLandscape = Math.min(w, h) < 560 && (mql ? mql.matches : w > h) && w > h && (w / Math.max(1, h) >= 1.2);
      setIsLandscape(isPhoneLandscape);
      if (isPhoneLandscape) {
        prevLandRef.current = true;
      } else if (!isPhoneLandscape && prevLandRef.current) {
        // Only clear manualStandBy when physically returning from landscape -> portrait (prevents launch race)
        prevLandRef.current = false;
        setStandByDismissed(false);
        setManualStandBy(false);
      }
    };

    const debouncedCheck = () => {
      if (timeoutId) clearTimeout(timeoutId);
      // 220ms settle lets Android BLASTSyncEngine rotation snapshot finish before React swaps heavy layout
      timeoutId = setTimeout(checkOrientation, 220);
    };

    checkOrientation();
    mql?.addEventListener?.('change', debouncedCheck);
    window.addEventListener('resize', debouncedCheck);
    window.addEventListener('orientationchange', debouncedCheck);
    return () => {
      if (timeoutId) clearTimeout(timeoutId);
      mql?.removeEventListener?.('change', debouncedCheck);
      window.removeEventListener('resize', debouncedCheck);
      window.removeEventListener('orientationchange', debouncedCheck);
    };
  }, []);

  const anyModalActive = showProfile || showParty || showEqualizer || showAddToPlaylist || showSleepTimer || showQuality || showQueue || !!artistTrack;

  const isInputFocused = () => {
    if (typeof document === 'undefined') return false;
    const el = document.activeElement;
    if (!el) return false;
    const tag = el.tagName.toLowerCase();
    return tag === 'input' || tag === 'textarea' || (el as HTMLElement).isContentEditable;
  };

  // StandBy Clock mode: active when explicitly toggled OR auto in landscape (only when auto-dock enabled, no modals open, and user not typing)
  const isStandByActive = manualStandBy || (!isAndroidTv && !standByDismissed && isLandscape && autoStandByEnabled && !anyModalActive && !inputFocused);
  const isSyncActive = Boolean(partyCode);

  const updateState = useCallback((patch: Partial<PlayerState>) => {
    setPlayerState(prev => ({ ...prev, ...patch }));
  }, []);

  const androidVolume = Capacitor.getPlatform() === 'android';
  const nativeVolumeAvailable = useRef(androidVolume);
  const pendingVolume = useRef<number | null>(null);
  const changingVolume = useRef(false);
  const latestVolumeAt = useRef(0);
  const controlVolume = useRef(playerState.volume);
  controlVolume.current = playerState.volume;
  const changePlaybackVolume = useCallback((volume: number) => {
    const level = Math.max(0, Math.min(1, volume));
    controlVolume.current = level;
    updateState({ volume: level });
    if (!nativeVolumeAvailable.current) {
      engine.setVolume(level);
      return;
    }

    latestVolumeAt.current = performance.now();
    pendingVolume.current = level;
    if (changingVolume.current) return;
    changingVolume.current = true;
    void (async () => {
      try {
        while (pendingVolume.current !== null) {
          const next = pendingVolume.current;
          pendingVolume.current = null;
          await NativeMediaNotification.setMediaVolume({ level: next });
          if (engine.volume !== 1) engine.setVolume(1);
        }
      } catch {
        nativeVolumeAvailable.current = false;
        pendingVolume.current = null;
        engine.setVolume(controlVolume.current);
      } finally {
        changingVolume.current = false;
      }
    })();
  }, [updateState]);

  useEffect(() => {
    if (!androidVolume) return;
    let active = true;
    let reading = false;
    const read = async () => {
      if (reading || changingVolume.current || document.hidden || !nativeVolumeAvailable.current) return;
      const pendingSince = latestVolumeAt.current;
      if (pendingSince && performance.now() - pendingSince < 850) return;
      reading = true;
      try {
        const { level } = await NativeMediaNotification.getMediaVolume();
        if (!active || changingVolume.current || pendingSince !== latestVolumeAt.current ||
            Math.abs(controlVolume.current - level) < 0.001) return;
        controlVolume.current = level;
        updateState({ volume: level });
      } catch {
        nativeVolumeAvailable.current = false;
      } finally {
        reading = false;
      }
    };
    void read();
    const timer = window.setInterval(read, 850);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [androidVolume, updateState]);

  useEffect(() => {
    const track = playerState.currentTrack;
    if (!track || isLiveRadioTrack(track) || !playerState.isPlaying || !autoplayRadio) return;
    const timer = window.setInterval(() => {
      if (engine.currentTrack?.id !== track.id || !engine.isPlaying) return;
      if (engine.currentTime >= Math.min(60, (track.duration || 180) * 0.75)) {
        engagedRadioTrack.current = track;
        window.clearInterval(timer);
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [playerState.currentTrack?.id, playerState.isPlaying, autoplayRadio]);

  const refillRadio = useCallback((current: Track, explicit = false) => {
    if (isLiveRadioTrack(current)||(!explicit&&engine.queue[engine.queueIndex]?.assistantSource)) return Promise.resolve();
    const seed = radioSeed.current ??= current;
    const generation = radioGeneration.current;
    const requestKey = JSON.stringify([generation, seed.id, current.id, playerState.quality, engine.queueIndex,
      engine.queue.map(track => track.id), [...radioExcluded.current]]);
    if (radioRequest.current?.key === requestKey) return radioRequest.current.result;
    const excluded = radioExcluded.current;
    const previous = previousRadioBatch.current;
    const blocked = (track: Track | SearchResult, keys: ReadonlySet<string>) =>
      keys.has(track.id) || keys.has(buildSearchDedupKey(track)) || recordingAliases(track).some(alias => keys.has(alias));
    setAutoplayLoading(true);
    const result = (async () => {
      const query = radioContext.current;
      const [pools, history, liked] = await Promise.all([
        sessionRadio(seed, engagedRadioTrack.current ?? seed, playerState.quality, query),
        getHistory(120).catch(() => []),
        getAllLikedTracks().catch(() => []),
      ]);
      const cutoff = Date.now() - 90 * 60_000;
      const heard = history.filter(entry => entry.startedAt >= cutoff && entry.durationPlayed >= 10).map(entry =>
        entry.track ?? { id: entry.trackId, title: entry.trackTitle, artist: entry.artist });
      if (!radioEnabled.current || radioGeneration.current !== generation || radioRequest.current?.key !== requestKey ||
          radioExcluded.current !== excluded || radioSeed.current !== seed ||
          engine.currentTrack?.id !== current.id || (partyCodeRef.current && !isPartyHostRef.current)) return;
      const queue = [...engine.queue];
      const slots = 8 - queue.slice(engine.queueIndex + 1).filter(track => track.queueOrigin === 'autoplay').length;
      const queuedKeys = new Set(queue.map(buildSearchDedupKey));
      const allowed = (hit: SearchResult) =>
        !queuedKeys.has(buildSearchDedupKey(hit)) && !blocked(hit, excluded) &&
        !queue.some(track => sameRecording(track, hit)) && !heard.some(track => sameRecording(track, hit));
      const rank = (includePrevious = false) => selectRadio(seed, query, pools, history, liked, queue, slots,
        hit => allowed(hit) && (includePrevious || !blocked(hit, previous)));
      let selected = rank();
      if (selected.length < slots) {
        const intent = radioIntent(seed, query);
        const extra = intent.search || [seed.title.replace(/\s*\(From .*$/i, ''), seed.artist.split(',')[0]].join(' ');
        const found = await searchAll(extra, playerState.quality).catch(() => []);
        if (radioRequest.current?.key !== requestKey || !radioEnabled.current) return;
        const familiar = [...liked, ...history.flatMap(h => h.durationPlayed >= 30 && h.track ? [h.track] : [])]
          .filter(t => !isLiveRadioTrack(t) && t.source !== 'local' && (t.album && t.album === seed.album ||
            t.artist === seed.artist || (intent.search && radioIntent(t, '').search === intent.search)))
          .map(t => ({ ...t, saavnId: t.id.startsWith('js_') ? t.id.slice(3) : undefined, genre: t.language || t.genre }));
        const related = found.filter(hit => {
          if (intent.search) return true;
          const sharedArtist = seed.artist.split(',').some(name => name.trim() &&
            hit.artist.split(',').some(other => name.trim().toLowerCase() === other.trim().toLowerCase()));
          return sharedArtist || (seed.album && seed.album === hit.album && !/^(single|unknown album|youtube music)$/i.test(seed.album));
        });
        pools[2] = [...pools[2], ...related, ...familiar];
        selected = rank();
        if (selected.length < slots) {
          for (const hit of rank(true)) {
            if (selected.length >= slots) break;
            if (!selected.some(t => sameRecording(t, hit) || t.id === hit.id)) selected.push(hit);
          }
        }
      }
      const tracks = await Promise.all(selected.map(hit => buildTrack(hit, playerState.quality)));
      if (!radioEnabled.current || radioGeneration.current !== generation || radioRequest.current?.key !== requestKey ||
          radioSeed.current !== seed || engine.currentTrack?.id !== current.id ||
          (partyCodeRef.current && !isPartyHostRef.current)) return;
      for (const track of tracks) {
        if (!blocked(track, excluded) && !engine.queue.some(existing => sameRecording(existing, track))) {
          engine.appendToQueue(track);
        }
      }
      if (!tracks.length && slots === 8) {
        radioRequest.current = null;
        setAutoplayLoading(false);
        if (explicit) showPartyToast('No new matches right now. Try again shortly.', 'info');
        return;
      }
      // Record the settled queue key so a sparse result does not immediately trigger the same fetch.
      if (radioRequest.current?.key === requestKey) {
        radioRequest.current.key = JSON.stringify([generation, seed.id, current.id, playerState.quality,
          engine.queueIndex, engine.queue.map(track => track.id), [...excluded]]);
      }
    })().catch(() => {
      if (radioRequest.current?.result !== result) return;
      radioRequest.current = null;
      setAutoplayLoading(false);
      if (explicit) showPartyToast('Couldn’t refresh Auto-Queue. Try again.', 'warning');
    }).finally(() => {
      if (radioRequest.current?.result === result) setAutoplayLoading(false);
    });
    radioRequest.current = { key: requestKey, result };
    return result;
  }, [playerState.quality, showPartyToast]);

  const upNext = playerState.queue.slice(playerState.queueIndex + 1);
  const autoAhead = upNext.filter(track => track.queueOrigin === 'autoplay').length;
  const manualAhead = upNext.length - autoAhead;
  useEffect(() => {
    const track = playerState.currentTrack;
    if (!autoplayRadio || !track || !playerState.isPlaying || (partyCode && !isPartyHost)) return;
    if (manualAhead >= 6 || autoAhead >= 6) return;
    void refillRadio(track);
    const retry = () => {
      if (engine.currentTrack?.id === track.id && radioEnabled.current && !radioRequest.current) void refillRadio(track);
    };
    const timer = window.setTimeout(retry, 18000);
    window.addEventListener('online', retry);
    return () => { clearTimeout(timer); window.removeEventListener('online', retry); };
  }, [autoplayRadio, playerState.currentTrack, playerState.isPlaying, autoAhead, manualAhead, partyCode, isPartyHost, refillRadio]);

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

  const exitStandByMode = useCallback((wasManual: boolean) => {
    setStandByDismissed(true);
    if (wasManual) {
      setManualStandBy(false);
      if (standByOrientTimerRef.current) {
        clearTimeout(standByOrientTimerRef.current);
      }
      mediaNotificationService.setScreenOrientation('portrait');
      standByOrientTimerRef.current = setTimeout(() => {
        standByOrientTimerRef.current = null;
        mediaNotificationService.setScreenOrientation('unspecified');
      }, 350);
    }
  }, []);

  const enterStandByMode = useCallback(() => {
    if (standByOrientTimerRef.current) {
      clearTimeout(standByOrientTimerRef.current);
      standByOrientTimerRef.current = null;
    }
    setStandByDismissed(false);
    setManualStandBy(true);
    mediaNotificationService.setScreenOrientation('landscape');
  }, []);

  const dismissTopOverlay = useCallback(() => {
    // Match exact visual z-index stacking order (highest layer closes first)
    // 1. Track action menus & nested top dialogs (priority >= 251, z-[300])
    if (handleBackGesture(251, Infinity)) return true;

    const s = stateRef.current;
    // 2. z-[250] overlays & PlaylistView dialogs
    if (s.showSleepTimer) { setShowSleepTimer(false); return true; }
    if (s.showAddToPlaylist) { setShowAddToPlaylist(false); return true; }
    if (s.showEqualizer) { setShowEqualizer(false); return true; }
    if (handleBackGesture(210, 250)) return true;

    // 3. z-[220] Queue drawer
    if (s.showQueue) { setShowQueue(false); return true; }

    // 4. Inner dialogs inside Profile/Party (priority 50..209: Privacy, Help, WidgetSheet, Party QR)
    if (handleBackGesture(50, 209)) return true;

    // 5. z-[200] primary modals
    if (s.showProfile) { setShowProfile(false); return true; }
    if (s.showParty) { setShowParty(false); return true; }
    if (s.showQuality) { setShowQuality(false); return true; }

    // 6. z-[150] StandBy dock & z-[100] Fullscreen player
    if (s.isStandByActive) {
      exitStandByMode(s.manualStandBy);
      return true;
    }
    if (s.fullscreen) { closeArtist(); setFullscreen(false); return true; }

    // 7. Tab-level sub-views (LocalMusicView, Playlist detail, etc.)
    if (handleBackGesture(-Infinity, 49)) return true;

    if (s.activeTab !== 'home') { setActiveTab('home'); return true; }
    return false;
  }, [closeArtist, exitStandByMode]);

  // Maintain 1:1 browser history stack entries across stacked overlays so Back closes one layer at a time
  const [subOverlayCount, setSubOverlayCount] = useState(0);
  useEffect(() => subscribeBackHandlerCount(setSubOverlayCount), []);

  const overlayPushCountRef = useRef(0);
  const handlingPopStateRef = useRef(false);
  const ignoringProgrammaticPopCountRef = useRef(0);
  const ignorePopTimerRef = useRef<number | null>(null);
  const popStateResetTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const activeOverlayCount =
      (showSleepTimer ? 1 : 0) +
      (showAddToPlaylist ? 1 : 0) +
      (showEqualizer ? 1 : 0) +
      (showParty ? 1 : 0) +
      (showProfile ? 1 : 0) +
      (showQueue ? 1 : 0) +
      (showQuality ? 1 : 0) +
      (fullscreen ? 1 : 0) +
      (isStandByActive ? 1 : 0) +
      subOverlayCount;

    if (activeOverlayCount > overlayPushCountRef.current) {
      const toPush = activeOverlayCount - overlayPushCountRef.current;
      for (let i = 0; i < toPush; i++) {
        overlayPushCountRef.current += 1;
        window.history.pushState({ overlay: true, depth: overlayPushCountRef.current }, '');
      }
    } else if (activeOverlayCount < overlayPushCountRef.current) {
      const toPop = overlayPushCountRef.current - activeOverlayCount;
      overlayPushCountRef.current = activeOverlayCount;
      if (!handlingPopStateRef.current && window.history.state?.overlay) {
        ignoringProgrammaticPopCountRef.current += toPop;
        if (ignorePopTimerRef.current !== null) clearTimeout(ignorePopTimerRef.current);
        ignorePopTimerRef.current = window.setTimeout(() => {
          ignoringProgrammaticPopCountRef.current = 0;
          ignorePopTimerRef.current = null;
        }, 450);
        window.history.go(-toPop);
      }
    }
  }, [showSleepTimer, showAddToPlaylist, showEqualizer, showParty, showProfile, showQueue, showQuality, fullscreen, isStandByActive, subOverlayCount]);

  // Dual-layer back listener: Capacitor hardware back + popstate + left-edge touch swipe
  useEffect(() => {
    let cleanedUp = false;
    let sub: { remove?: () => Promise<void> } | null = null;
    try {
      Promise.resolve(
        CapApp.addListener('backButton', () => {
          const dismissed = dismissTopOverlay();
          if (!dismissed) {
            CapApp.minimizeApp();
          }
        })
      ).then((handle) => {
        if (cleanedUp) {
          handle?.remove?.().catch(() => {});
        } else {
          sub = handle;
        }
      }).catch(() => {});
    } catch (_) {}

    const onPopState = () => {
      if (ignoringProgrammaticPopCountRef.current > 0) {
        ignoringProgrammaticPopCountRef.current = Math.max(0, ignoringProgrammaticPopCountRef.current - 1);
        if (ignoringProgrammaticPopCountRef.current === 0 && ignorePopTimerRef.current !== null) {
          clearTimeout(ignorePopTimerRef.current);
          ignorePopTimerRef.current = null;
        }
        return;
      }
      handlingPopStateRef.current = true;
      overlayPushCountRef.current = Math.max(0, overlayPushCountRef.current - 1);
      dismissTopOverlay();
      if (popStateResetTimerRef.current !== null) clearTimeout(popStateResetTimerRef.current);
      popStateResetTimerRef.current = window.setTimeout(() => {
        handlingPopStateRef.current = false;
        popStateResetTimerRef.current = null;
      }, 150);
    };
    window.addEventListener('popstate', onPopState);

    // Native-like left edge swipe detection (leftmost 35px swiped right)
    let startX = 0;
    let startY = 0;
    let isEdgeSwipe = false;

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length === 1) {
        const targetEl = e.target as HTMLElement | null;
        if (
          typeof targetEl?.closest === 'function' &&
          targetEl.closest('.overflow-x-auto, .dcc-root, input[type="range"], [role="slider"], [role="dialog"], .touch-none, [data-no-global-haptic="true"], button, a')
        ) {
          return;
        }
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
      cleanedUp = true;
      if (sub && typeof sub.remove === 'function') {
        sub.remove().catch(() => {});
      }
      if (ignorePopTimerRef.current !== null) {
        clearTimeout(ignorePopTimerRef.current);
        ignorePopTimerRef.current = null;
      }
      if (popStateResetTimerRef.current !== null) {
        clearTimeout(popStateResetTimerRef.current);
        popStateResetTimerRef.current = null;
      }
      window.removeEventListener('popstate', onPopState);
      window.removeEventListener('touchstart', onTouchStart);
      window.removeEventListener('touchend', onTouchEnd);
    };
  }, [dismissTopOverlay]);

  // Connect sleep timer fade-out & pause callbacks
  useEffect(() => {
    sleepTimerService.setFadeCallback((factor) => {
      engine.setSleepFadeFactor(factor);
    });
    sleepTimerService.setTriggerCallback(() => {
      engine.pause();
      engine.setSleepFadeFactor(1);
    });
  }, []);

  // Sync initial liked track IDs from offline storage
  useEffect(() => {
    getAllLikedTrackIds().then(setLikedIds);
  }, []);

  // Precache UI images once at launch + track download status of current track
  useEffect(() => {
    precacheAppImages();
  }, []);

  useEffect(() => {
    const curId = playerState.currentTrack?.id;
    let cancelled = false;
    let wasDownloading = false;
    if (curId) {
      isTrackDownloaded(curId).then((dl) => {
        if (!cancelled) setIsCurrentDownloaded(dl);
      });
    } else {
      setIsCurrentDownloaded(false);
    }
    const unsub = subscribeToDownloads((downloads) => {
      if (cancelled) return;
      const id = playerState.currentTrack?.id;
      if (id && downloads.has(id)) {
        wasDownloading = true;
        const item = downloads.get(id)!;
        setDownloadProgress({ isDownloading: true, percent: item.percent });
      } else {
        setDownloadProgress({ isDownloading: false, percent: 0 });
        if (id && wasDownloading) {
          wasDownloading = false;
          isTrackDownloaded(id).then((dl) => {
            if (!cancelled) setIsCurrentDownloaded(dl);
          });
        }
      }
    });
    return () => {
      cancelled = true;
      unsub();
    };
  }, [playerState.currentTrack?.id]);

  const handleDownloadCurrent = useCallback(async () => {
    const tr = playerState.currentTrack;
    if (!tr || downloadProgress.isDownloading) return;
    try {
      hapticSelection();
      const isDownloaded = await toggleDownloadTrack(tr);
      setIsCurrentDownloaded(isDownloaded);
    } catch (e) {
      console.warn('Failed to toggle download track', e);
    }
  }, [playerState.currentTrack, downloadProgress.isDownloading]);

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

    engine.onAnalyserChange = (a) => setAnalyser(a);
    const position = androidVolume ? readLauncherPosition() : null;
    let lastPositionSavedAt = 0;
    const saveCurrentPosition = (track: Track, seconds: number) => {
      if (!androidVolume) return;
      playedTrackId.current = track.id;
      lastPositionSavedAt = Date.now();
      saveLauncherPosition(track.id, isLiveRadioTrack(track) ? 0 : seconds);
    };
    let initCancelled = false;
    let activeUnlockHandler: (() => void) | null = null;
    const clearAutoplayUnlock = () => {
      if (activeUnlockHandler) {
        window.removeEventListener('pointerdown', activeUnlockHandler);
        window.removeEventListener('keydown', activeUnlockHandler);
        activeUnlockHandler = null;
      }
    };

    engine.init().then(async () => {
      if (initCancelled) return;
      setAnalyser(engine.getAnalyser());
      engine.setQuality(DEFAULT_STATE.quality);
      engine.setLosslessHz(DEFAULT_STATE.losslessHz);
      updateState({
        volume: androidVolume ? controlVolume.current : engine.volume,
        isMuted: engine.muted,
        shuffle: engine.shuffle,
        repeat: engine.repeat,
        quality: engine.quality,
      });

      const hasPartyUrlParam = typeof window !== 'undefined' && /^\d{6}$/.test(new URLSearchParams(window.location.search).get('party') || '');
      if (engine.isPartyGuest || partyCodeRef.current || hasPartyUrlParam) {
        setPlaybackRestored(true);
        return;
      }

      const restored = engine.getRestoredSession();
      if (restored.track && restored.queue.length > 0) {
        engine.queue = restored.queue.filter((track, index) => radioEnabled.current || index <= restored.queueIndex || track.queueOrigin !== 'autoplay');
        engine.queueIndex = restored.queueIndex;
        updateState({ queue: [...engine.queue], queueIndex: restored.queueIndex });
        await engine.loadTrack(restored.track, false);
        if (initCancelled) return;
        if (!engine.isPartyGuest && !partyCodeRef.current && position?.trackId === restored.track.id) {
          playedTrackId.current = position.trackId;
          if (position.seconds > 0) await engine.restoreTrackPosition(position.trackId, position.seconds);
        }
        if (initCancelled) return;
        setPlaybackRestored(true);
        if (engine.isPartyGuest || partyCodeRef.current) return;
        const pendingWidgetAct = (window as any).__veenaPendingWidgetAction;
        if (pendingWidgetAct) {
          delete (window as any).__veenaPendingWidgetAction;
          if (pendingWidgetAct === 'play') engine.play('local', false, true);
          else if (pendingWidgetAct === 'next') engine.next();
          else if (pendingWidgetAct === 'prev') engine.prev();
        }
        return;
      }

      setPlaybackRestored(true);
      // First launch / no valid prior session: hydrate silently from user's live regional trending feed
      try {
        const launch = await saavnGetLaunchData('high');
        if (initCancelled || engine.isPartyGuest || partyCodeRef.current) return;
        const trending = launch?.trendingSongs?.slice(0, 12) || [];
        if (trending.length > 0 && !engine.currentTrack && !engine.isPlaying) {
          const built = await Promise.all(trending.map((r) => buildTrack(r, DEFAULT_STATE.quality)));
          if (initCancelled || engine.isPartyGuest || partyCodeRef.current) return;
          if (built.length > 0 && !engine.currentTrack && !engine.isPlaying) {
            engine.queue = built;
            engine.queueIndex = 0;
            updateState({ queue: built, queueIndex: 0 });
            await engine.loadTrack(built[0], false);
            if (!initCancelled && !engine.isPartyGuest && !partyCodeRef.current) {
              const pendingWidgetAct = (window as any).__veenaPendingWidgetAction;
              if (pendingWidgetAct) {
                delete (window as any).__veenaPendingWidgetAction;
                if (pendingWidgetAct === 'play') engine.play('local', false, true);
                else if (pendingWidgetAct === 'next') engine.next();
                else if (pendingWidgetAct === 'prev') engine.prev();
              }
            }
          }
        }
      } catch {}
    }).catch(() => {
      if (!initCancelled) setPlaybackRestored(true);
    });

    engine.onRecordingStarted = track => musicSession.started(track);
    engine.onPlayStateChange = (playing, origin = 'local') => {
      const track = engine.currentTrack;
      if (track && !engine.isPartyGuest && (playing || playedTrackId.current === track.id)) {
        saveCurrentPosition(track, engine.currentTime);
      }
      updateState({ isPlaying: playing });
      mediaNotificationService.syncPlayState(playing, engine.currentTime, engine.duration);
      if (partyCodeRef.current && isPartyHostRef.current && origin === 'local') {
        if (playing) {
          if (engine.currentTrack) {
            const roomPos = engine.getRoomAirPosition();
            if (partyClient.peers.length > 0) {
              const scheduledAt = partyClient.serverNow() + 550;
              const roomStartPos = roomPos + 0.55;
              partyClient.broadcastPlay(engine.currentTrack, roomStartPos, scheduledAt);
              partyClient.startEngineDriftCorrection(engine, scheduledAt, roomStartPos);
            } else {
              const nowSrv = partyClient.serverNow();
              partyClient.syncHostState(
                engine.currentTrack,
                engine.queue,
                engine.queueIndex,
                true,
                roomPos
              );
              partyClient.startEngineDriftCorrection(engine, nowSrv, roomPos);
            }
            partyClient.attachHostOffsetListener(engine);
            partyClient.startHostBeacon(() => ({
              track: engine.currentTrack,
              queueIndex: engine.queueIndex,
              isPlaying: engine.isPlaying,
              roomAirPos: engine.getRoomAirPosition(),
            }));
          }
        } else {
          partyClient.stopDriftCorrection();
          partyClient.broadcastPause(engine.getRoomAirPosition());
        }
      }
    };
    engine.onTrackMetaUpdate = (track) => {
      updateState({ currentTrack: track, queue: [...engine.queue], queueIndex: engine.queueIndex });
      mediaNotificationService.syncPlayState(engine.isPlaying, engine.currentTime, track.duration);
    };
    let historyStartedAt = Date.now();
    let historyRecorded = false;
    let historyComplete = false;
    let historyEngagementRecorded = false;
    const recordListening = (track: Track, seconds: number, duration: number) => {
      void appendHistory({
        trackId: track.id,
        trackTitle: track.title,
        artist: track.artist,
        track,
        startedAt: historyStartedAt,
        durationPlayed: seconds,
        completionRatio: duration ? Math.min(seconds / duration, 1) : 0,
        quality: engine.getActiveAudioTelemetry().quality,
      }).catch(() => {});
    };
    engine.onProgressUpdate = (progress, cur, dur) => {
      publishPlaybackProgress(progress);
      const track = engine.currentTrack;
      if (androidVolume && engine.isPlaying && !engine.isPartyGuest && track && Date.now() - lastPositionSavedAt >= 5000) {
        saveCurrentPosition(track, cur);
      }
      if (!historyRecorded && engine.isPlaying && track && cur >= 3) {
        historyRecorded = true;
        recordListening(track, cur, dur);
      }
      if (!historyEngagementRecorded && engine.isPlaying && track && cur >= Math.min(30, (dur || 180) * 0.6)) {
        historyEngagementRecorded = true;
        recordListening(track, cur, dur);
      }
      if (!historyComplete && engine.isPlaying && track && dur > 0 && cur >= dur * .85) {
        historyComplete = true;
        recordListening(track, cur, dur);
      }
      mediaNotificationService.updatePlaybackPosition(cur, engine.isPlaying, dur);
    };
    engine.onBuffering = (isBuffering) => {
      updateState({ isBuffering });
      mediaNotificationService.setLoadingState(isBuffering, engine.currentTrack);
    };
    engine.onQueueChange = (queue, queueIndex) => {
      updateState({ queue, queueIndex });
      setSavedQueuePlaylistId(null);
      if (partyCodeRef.current && isPartyHostRef.current) {
        partyClient.syncQueue(queue, queueIndex);
      }
    };
    engine.onTrackChange = (track, origin = 'local') => {
      historyStartedAt = Date.now();
      historyRecorded = false;
      historyComplete = false;
      historyEngagementRecorded = false;
      publishPlaybackProgress(0);
      updateState({ currentTrack: track, queue: [...engine.queue], queueIndex: engine.queueIndex });
      mediaNotificationService.notifyTrackChange(track, engine.isPlaying, engine.currentTime, track.duration, engine.queueIndex, engine.queue.length);
      mediaNotificationService.showTrackNotification(track.title, track.artist, track.artworkUrl);
      setLyrics([]);
      setLyricOffsetSec(0);
      loadTrackLyrics(track);
      if (partyCodeRef.current && isPartyHostRef.current && origin === 'local') {
        if (partyClient.peers.length > 0) {
          // Pause cleanly until two-phase pre-buffered barrier aligns Host + all Guests
          partyClient.stopDriftCorrection();
          engine.pauseForBarrier();
          partyClient.prepareTrack(track, 0, engine.queueIndex);
        } else {
          partyClient.syncHostState(
            track,
            engine.queue,
            engine.queueIndex,
            engine.isPlaying,
            engine.getRoomAirPosition()
          );
          if (engine.isPlaying) {
            partyClient.startEngineDriftCorrection(engine, partyClient.serverNow(), engine.getRoomAirPosition());
          }
          partyClient.attachHostOffsetListener(engine);
        }
      }
    };
    engine.onError = (err) => {
      console.error('[VEENA Audio]', err);
      if (err) showPartyToast(err, 'error');
    };
    engine.onAutoplayBlocked = () => {
      showPartyToast('Tap anywhere to unmute Sync', 'warning');
      clearAutoplayUnlock();
      const unlockOnce = () => {
        clearAutoplayUnlock();
        engine.unlockFromUserGesture();
        if (partyCodeRef.current && !isPartyHostRef.current) {
          handlePlayRef.current();
        } else {
          engine.play().catch(() => {});
        }
      };
      activeUnlockHandler = unlockOnce;
      window.addEventListener('pointerdown', unlockOnce, { once: true });
      window.addEventListener('keydown', unlockOnce, { once: true });
    };
    engine.onTrackEnd = () => {
      const pausedForSleep = sleepTimerService.onTrackEnded();
      const t = engine.currentTrack;
      if (t) recordListening(t, engine.currentTime, engine.duration);
      if (pausedForSleep) return true;
      if (partyCodeRef.current && isPartyHostRef.current && partyClient.peers.length > 0) {
        const nextIdx = engine.queue.length > 0 ? (engine.queueIndex + 1) % engine.queue.length : 0;
        if (engine.queue[nextIdx]) {
          partyClient.prepareTrack(engine.queue[nextIdx], 0, nextIdx);
          return true;
        }
        partyClient.requestNext();
        return true;
      }
      return false;
    };

    return () => {
      initCancelled = true;
      lyricsRequest.current?.abort();
      clearAutoplayUnlock();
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

    if (engine.currentTrack?.id === track.id && engine.hasValidLoadedStream()) {
      if (!isLiveRadioTrack(track)) engine.seekToTime(0);
      if (!engine.isPlaying) {
        void engine.play('local');
      }
      return;
    }

    if (partyCodeRef.current && !isPartyHostRef.current) {
      if (partyClient.djDemocracy) {
        radioContext.current = '';
        engagedRadioTrack.current = null;
        radioSeed.current = track;
        engine.setQueue([track], 0);
        partyClient.syncQueue([track], 0);
        partyClient.prepareTrack(track, 0, 0);
      } else {
        showPartyToast('Host locked controls', 'warning');
      }
      return;
    }

    const isLiveTrack = isLiveRadioTrack(track);
    if (isLiveTrack) {
      const curIsLive = isLiveRadioTrack(engine.currentTrack);
      if (engine.queue.length > 0 && !curIsLive) {
        setStashedMusicQueue({
          queue: [...engine.queue],
          queueIndex: engine.queueIndex,
          positionSec: engine.currentTime || 0,
        });
      }
    } else {
      setStashedMusicQueue(null);
    }

    radioContext.current = '';
    engagedRadioTrack.current = null;
    radioSeed.current = track;
    if (!isLiveTrack && !isLiveRadioTrack(engine.currentTrack) && engine.queue.length) {
      radioGeneration.current++;
      radioRequest.current = null;
      setAutoplayLoading(false);
      engine.clearUpcomingAutoplay(track);
      engine.playNowInQueue(track);
    } else engine.setQueue([track], 0);
  }, [showPartyToast]);

  const handleNextTrack = useCallback(() => {
    if (partyCodeRef.current) {
      if (isPartyHostRef.current || partyClient.djDemocracy) {
        const nextIdx = engine.queue.length > 0 ? (engine.queueIndex + 1) % engine.queue.length : 0;
        const nextTrack = engine.queue[nextIdx];
        if (nextTrack) {
          engine.queueIndex = nextIdx;
          updateState({ queueIndex: nextIdx });
          if (!isPartyHostRef.current || partyClient.peers.length > 0) {
            partyClient.prepareTrack(nextTrack, 0, nextIdx);
          } else {
            engine.loadTrack(nextTrack, true);
          }
        } else {
          partyClient.requestNext();
        }
      } else {
        showPartyToast('Host locked controls', 'warning');
      }
      return;
    }
    const outgoing = engine.currentTrack;
    if (outgoing?.queueOrigin === 'autoplay' && engine.currentTime < 15) {
      excludeFromRadio([outgoing]);
    }
    if (engine.queueIndex < engine.queue.length - 1 || engine.repeat !== 'none' || engine.shuffle) {
      engine.next();
      return;
    }
    const current = engine.currentTrack;
    if (autoplayRadio && current) {
      const index = engine.queueIndex;
      void refillRadio(current).then(() => {
        if (radioEnabled.current && engine.currentTrack === current && engine.queueIndex === index && index < engine.queue.length - 1) {
          engine.next();
        }
      });
    }
  }, [autoplayRadio, excludeFromRadio, refillRadio, showPartyToast]);

  const handlePrevTrack = useCallback(() => {
    if (partyCodeRef.current) {
      if (isPartyHostRef.current || partyClient.djDemocracy) {
        if (engine.currentTime > 3 && engine.currentTrack) {
          if (!isPartyHostRef.current || partyClient.peers.length > 0) {
            partyClient.prepareTrack(engine.currentTrack, 0, engine.queueIndex);
          } else {
            engine.seekToTime(0);
          }
        } else {
          const prevIdx = Math.max(0, engine.queueIndex - 1);
          const prevTrack = engine.queue[prevIdx];
          if (prevTrack) {
            engine.queueIndex = prevIdx;
            updateState({ queueIndex: prevIdx });
            if (!isPartyHostRef.current || partyClient.peers.length > 0) {
              partyClient.prepareTrack(prevTrack, 0, prevIdx);
            } else {
              engine.loadTrack(prevTrack, true);
            }
          } else {
            partyClient.requestPrev();
          }
        }
      } else {
        showPartyToast('Host locked controls', 'warning');
      }
      return;
    }
    if (engine.currentTime > 3 && engine.currentTrack) engagedRadioTrack.current = engine.currentTrack;
    engine.prev();
  }, [showPartyToast, updateState]);

  const handlePlay = useCallback((immediate = false) => {
    if (partyCodeRef.current && !isPartyHostRef.current) {
      guestPersonalPauseRef.current = false;
      if (partyClient.djDemocracy) {
        if (engine.currentTrack) {
          partyClient.prepareTrack(engine.currentTrack, engine.getRoomAirPosition(), engine.queueIndex);
        } else {
          engine.play('remote');
        }
        return;
      }

      // Personal Guest Resume -> Immediately auto-resync to Host's live song & exact beat
      partyClient.requestSyncState();
      const target = partyClient.getLiveSnapshotTarget();
      if (target?.track) {
        if (!target.isPlaying) {
          engine.prepareTrackForSync(target.track, target.position).then(() => {
            showPartyToast('Host is paused — synced to Host', 'info');
          });
          return;
        }
        const seq = ++partyEventSeqRef.current;
        engine.prepareTrackForSync(target.track, target.position).then(async () => {
          if (seq !== partyEventSeqRef.current || !partyCodeRef.current) return;
          const updated = partyClient.getLiveSnapshotTarget() || target;
          await engine.syncPlay(updated.scheduledAt, updated.position, () => partyClient.serverNow());
          if (seq !== partyEventSeqRef.current || !partyCodeRef.current) return;
          partyClient.startEngineDriftCorrection(engine, updated.scheduledAt, updated.position);
          showPartyToast('Auto-synced live with Host', 'info');
        });
        return;
      }
      engine.play('remote');
      return;
    }
    engine.play('local', false, immediate);
  }, [showPartyToast]);

  handlePlayRef.current = handlePlay;

  const handlePause = useCallback((immediate = false) => {
    if (partyCodeRef.current && !isPartyHostRef.current) {
      if (partyClient.djDemocracy) {
        guestPersonalPauseRef.current = false;
        partyClient.broadcastPause(engine.getRoomAirPosition());
        engine.pause('remote');
        partyClient.stopDriftCorrection();
      } else {
        // Personal Guest Pause: pause ONLY this device without disrupting the room
        guestPersonalPauseRef.current = true;
        engine.pause('remote');
        partyClient.stopDriftCorrection();
        showPartyToast('Paused locally • Tap Play to resync', 'info');
      }
      return;
    }
    engine.pause('local', immediate);
  }, [showPartyToast]);

  const handleSeek = useCallback((ratio: number) => {
    if (partyCodeRef.current && !isPartyHostRef.current && !partyClient.djDemocracy) {
      showPartyToast('Host locked seek', 'warning');
      return;
    }
    engine.seek(ratio);
    const dur = engine.duration || playerState.currentTrack?.duration || 0;
    const pos = Math.max(0, ratio * dur);
    mediaNotificationService.syncPlayState(engine.isPlaying, pos);
    if (partyCodeRef.current && (isPartyHostRef.current || partyClient.djDemocracy) && engine.currentTrack) {
      const airPos = engine.getRoomAirPosition();
      partyClient.broadcastSeek(airPos);
      if (engine.isPlaying) {
        partyClient.startEngineDriftCorrection(engine, partyClient.serverNow(), airPos);
      }
    }
  }, [playerState.currentTrack?.duration, showPartyToast]);

  const selectQueuedTrack = useCallback((index: number) => {
    const target = engine.queue[index];
    if (!target) return;
    if (partyCodeRef.current && !isPartyHostRef.current && !partyClient.djDemocracy) {
      showPartyToast('Host locked controls', 'warning');
      return;
    }
    engine.queueIndex = index;
    updateState({ queueIndex: index });
    if (partyCodeRef.current && !isPartyHostRef.current) {
      partyClient.syncQueue(engine.queue, index);
      partyClient.prepareTrack(target, 0, index);
    } else {
      engine.loadTrack(target, true);
    }
  }, [showPartyToast, updateState]);

  useEffect(() => {
    mediaNotificationService.updateCarQueue(playerState.queue, playerState.queueIndex);
  }, [playerState.queue, playerState.queueIndex]);

  // Route Android media controls through the same handlers as the phone player.
  useEffect(() => {
    const seekSec = (sec: number) => {
      const dur = engine.duration || playerState.currentTrack?.duration || 0;
      if (dur > 0) {
        handleSeek(Math.max(0, Math.min(1, sec / dur)));
      } else {
        engine.seekToTime(sec);
      }
    };
    mediaNotificationService.setActionHandlers({
      play: () => handlePlay(true),
      pause: () => handlePause(true),
      next: handleNextTrack,
      prev: handlePrevTrack,
      seek: seekSec,
      playFromSearch: (req) => setVoicePlayRequest(req),
      queueItem: (mediaId) => {
        const index = engine.queue.findIndex((track, position) => `${position}:${track.id}` === mediaId);
        if (index < 0) return;
        if (index === engine.queueIndex && engine.currentTrack?.id === engine.queue[index].id) {
          handlePlay(true);
        } else {
          selectQueuedTrack(index);
        }
      },
    });
    engine.onRemoteAction = (action, val) => {
      if (action === 'play') handlePlay(true);
      else if (action === 'pause') handlePause(true);
      else if (action === 'next') handleNextTrack();
      else if (action === 'prev') handlePrevTrack();
      else if (action === 'seek' && val !== undefined) seekSec(val);
    };
    return () => {
      engine.onRemoteAction = undefined;
    };
  }, [handlePlay, handlePause, handleNextTrack, handlePrevTrack, handleSeek, selectQueuedTrack, playerState.currentTrack?.duration]);

  const handlePlayAlbum = useCallback((tracks: Track[], title: string, artworkUrl?: string, assistantSource?:string) => {
    if (!tracks.length) return;
    const now = Date.now();
    if (now - lastTrackClickTime.current < 300) return;
    lastTrackClickTime.current = now;

    if (partyCodeRef.current && !isPartyHostRef.current) {
      if (partyClient.djDemocracy) {
        partyClient.syncQueue(tracks, 0);
        partyClient.prepareTrack(tracks[0], 0, 0);
      } else {
        showPartyToast('Host locked controls', 'warning');
      }
      return;
    }

    setStashedMusicQueue(null);
    resetRadioExclusions();
    radioContext.current = '';
    engagedRadioTrack.current = null;
    radioSeed.current = tracks[0];
    engine.setQueue(tracks.map(track => ({ ...track, assistantSource, queueOrigin: 'context' })), 0);
  }, [resetRadioExclusions, showPartyToast]);

  const handleRestoreStashedQueue = useCallback(() => {
    if (!stashedMusicQueue || stashedMusicQueue.queue.length === 0) return;
    const saved = stashedMusicQueue;
    setStashedMusicQueue(null);
    const targetTrack = saved.queue[saved.queueIndex] || saved.queue[0];
    engine.setQueue(saved.queue.filter((track, index) => radioEnabled.current || index <= saved.queueIndex || track.queueOrigin !== 'autoplay'), saved.queueIndex);
    if (targetTrack) {
      engine.loadTrack(targetTrack, true).then(() => {
        if (saved.positionSec > 1 && engine.currentTrack?.id === targetTrack.id) {
          engine.seekToTime(saved.positionSec);
        }
      });
    }
    showPartyToast('Resumed previous music queue', 'info');
  }, [stashedMusicQueue, showPartyToast]);

  const handleApplyLyricLines = useCallback((lines: LyricLine[], trackId: string) => {
    if (engine.currentTrack?.id !== trackId) return;
    const persisted = saveChoice(trackId, {lines, offset: 0, view: 'Original'}, true);
    setManualLyrics(true);
    setLyricDisplay('Original');
    lyricsRequest.current?.abort();
    setLyrics(lines);
    setLyricOffsetSec(0);
    setIsLoadingLyrics(false);
    return persisted;
  }, []);

  const handleSelectSearchResult = useCallback(async (
    result: SearchResult,
    results?: SearchResult[],
    mode: 'smart_insert' | 'replace' = 'smart_insert',
    preparedTrack?: Track,
    query = '',
    selectedArtist?:string,
  ) => {
    voicePlaySeqRef.current++;
    const seq = ++searchSelectSeq.current;
    updateState({ isBuffering: true });
    try {
      const chosen = preparedTrack ?? await buildTrack(result, playerState.quality);
      if (seq !== searchSelectSeq.current) return;

      // In Party Mode as Guest: queue on Host if locked, or broadcast barrier play if DJ Democracy is ON
      if (partyCodeRef.current && !isPartyHostRef.current) {
        if (!partyClient.djDemocracy) {
          partyClient.requestAddQueue(chosen);
          updateState({ isBuffering: false });
          showPartyToast(`Queued "${chosen.title}" on Host`, 'info');
          return;
        }
        let nextQueue: Track[];
        let nextIdx: number;
        if (mode === 'smart_insert' && engine.queue.length > 0) {
          nextQueue = [...engine.queue];
          nextIdx = Math.min(nextQueue.length, engine.queueIndex + 1);
          const duplicate = nextQueue.findIndex((track, index) => index >= nextIdx && track.id === chosen.id);
          if (duplicate >= 0) nextQueue.splice(duplicate, 1);
          nextQueue.splice(nextIdx, 0, { ...chosen, queueOrigin: 'play_next' });
        } else {
          const list = mode === "replace" && results?.length ? results : [result];
          nextQueue = await Promise.all(list.map((r) => buildTrack(r, playerState.quality)));
          if (seq !== searchSelectSeq.current) return;
          nextIdx = Math.max(0, nextQueue.findIndex((r) => r.id === chosen.id));
        }
        guestPersonalPauseRef.current = false;
        engine.queue = nextQueue;
        engine.queueIndex = nextIdx;
        updateState({ queue: [...nextQueue], queueIndex: nextIdx, isBuffering: false });
        partyClient.syncQueue(nextQueue, nextIdx);
        partyClient.prepareTrack(nextQueue[nextIdx] || chosen, 0, nextIdx);
        return;
      }

      radioContext.current = query;
      engagedRadioTrack.current = null;
      radioSeed.current = chosen;
      if (mode === 'smart_insert') {
        radioGeneration.current++;
        radioRequest.current = null;
        setAutoplayLoading(false);
        engine.clearUpcomingAutoplay(chosen);
      }
      // Same track already loaded -> restart cleanly from 0:00 and ensure active playback
      if (mode === 'smart_insert' && engine.currentTrack?.id === chosen.id && engine.hasValidLoadedStream()) {
        engine.seekToTime(0);
        if (!engine.isPlaying) {
          void engine.play('local');
        }
        updateState({ isBuffering: false, queue: [...engine.queue] });
        return;
      }

      // Preserve playback history and the songs the listener explicitly queued.
      if (mode === 'smart_insert' && engine.queue.length > 0) {
        engine.playNowInQueue(chosen);
        return;
      }

      const list = mode === "replace" && results?.length ? results : [result];
      const tracks = await Promise.all(list.map((r) => buildTrack(r, playerState.quality)));
      const idx = Math.max(0, list.findIndex((r) => r.id === result.id));
      if (seq !== searchSelectSeq.current) return;
      if (mode === 'replace') resetRadioExclusions();
      engine.setQueue(tracks, idx);
      if(selectedArtist)musicSession.tagQueue(engine.queue,selectedArtist);
    } catch (err) {
      if (seq === searchSelectSeq.current) {
        showPartyToast('Couldn’t start this recording. Try another version.', 'error');
        console.error('[VEENA] Failed to load track:', err);
        updateState({ isBuffering: false });
      }
    }
  }, [playerState.quality, resetRadioExclusions, updateState, showPartyToast]);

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

      // If any modal or dialog is open, do not hijack global playback shortcuts
      if (anyModalActive || (typeof document !== 'undefined' && document.querySelector('[role="dialog"]'))) {
        return;
      }

      // Desktop Media Shortcuts
      switch (e.code) {
        case 'Space': {
          const tag = activeEl?.tagName?.toUpperCase();
          if (tag === 'BUTTON' || tag === 'A' || activeEl?.getAttribute('role') === 'button') {
            return;
          }
          e.preventDefault();
          hapticLight();
          if (engine.isPlaying) {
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
          const dur = engine.duration || 0;
          if (dur > 0) {
            const cur = engine.currentTime;
            const target = Math.max(0, cur - step);
            handleSeek(target / dur);
          }
          break;
        }

        case 'ArrowRight': {
          e.preventDefault();
          hapticLight();
          const step = e.shiftKey ? 15 : 5;
          const dur = engine.duration || 0;
          if (dur > 0) {
            const cur = engine.currentTime;
            const target = Math.min(dur, cur + step);
            handleSeek(target / dur);
          }
          break;
        }

        case 'ArrowUp': {
          e.preventDefault();
          hapticLight();
          changePlaybackVolume(controlVolume.current + 0.08);
          break;
        }

        case 'ArrowDown': {
          e.preventDefault();
          hapticLight();
          changePlaybackVolume(controlVolume.current - 0.08);
          break;
        }

        case 'KeyM': {
          e.preventDefault();
          hapticSelection();
          engine.toggleMute();
          updateState({ isMuted: engine.muted });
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
    anyModalActive,
    dismissTopOverlay,
    fullscreen,
    handleSeek,
    handlePlay,
    handlePause,
    handleNextTrack,
    handlePrevTrack,
    updateState,
  ]);

  // ---- Quality change (hot-swaps active track bitrate/lossless immediately) --
  const handleQualitySelect = useCallback((quality: AudioQuality, hz?: 48000 | 96000 | 192000) => {
    const nextHz = hz ?? playerState.losslessHz;
    const isRatePick = hz !== undefined;
    try {
      localStorage.setItem('veena_audio_quality', quality);
      if (hz) localStorage.setItem('veena_lossless_hz', String(hz));
    } catch (_) {}
    updateState({ quality, losslessHz: nextHz });
    // Keep modal open when selecting 'lossless' so the user can pick 48/96/192 kHz DAC rates
    if (quality !== 'lossless' || isRatePick) {
      setShowQuality(false);
    }
    engine.reloadCurrentTrackAtQuality(quality, hz).catch(() => {});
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

      if (role === 'host') {
        const roomPos = engine.getRoomAirPosition();
        if (engine.queue.length > 0) {
          partyClient.syncQueue(engine.queue, engine.queueIndex);
        }
        partyClient.syncHostState(
          engine.currentTrack,
          engine.queue,
          engine.queueIndex,
          engine.isPlaying,
          roomPos
        );
        if (engine.isPlaying) {
          partyClient.startEngineDriftCorrection(engine, partyClient.serverNow(), roomPos);
        }
        partyClient.attachHostOffsetListener(engine);
        partyClient.startHostBeacon(() => ({
          track: engine.currentTrack,
          queueIndex: engine.queueIndex,
          isPlaying: engine.isPlaying,
          roomAirPos: engine.getRoomAirPosition(),
        }));
        return;
      }

      if (Array.isArray(event.room?.queue) && event.room.queue.length > 0) {
        engine.queue = [...event.room.queue];
        if (event.room.currentTrackIndex !== undefined) {
          engine.queueIndex = event.room.currentTrackIndex;
        }
        updateState({ queue: [...engine.queue], queueIndex: engine.queueIndex });
      }
      // Respect Guest personal pause when DJ Democracy is OFF until user taps Play
      if (guestPersonalPauseRef.current && !partyClient.djDemocracy) {
        return;
      }
      if (event.room?.playback?.isPlaying === true && event.room?.currentTrack) {
        const pb = event.room.playback;
        const tr = event.room.currentTrack;
        if (engine.isPreparingTrack(tr.id)) {
          return;
        }
        const anchorTime = pb.anchorServerTime || partyClient.serverNow();
        const anchorPos = pb.position || 0;
        const expectedNow = anchorPos + Math.max(0, (partyClient.serverNow() - anchorTime) / 1000);
        // If already playing same track cleanly within 280ms, let VPhase slew smoothly instead of restarting
        if (engine.isPlaying && engine.currentTrack?.id === tr.id && Math.abs(engine.getRoomAirPosition() - expectedNow) < 0.28) {
          return;
        }
        const seq = ++partyEventSeqRef.current;
        engine.prepareTrackForSync(tr, expectedNow).then(async () => {
          if (seq !== partyEventSeqRef.current || !partyCodeRef.current) return;
          const latest = partyClient.getLiveSnapshotTarget();
          const liveNow = partyClient.serverNow();
          const validLatest = latest && latest.track?.id === tr.id && latest.isPlaying ? latest : null;
          const sched = validLatest ? validLatest.scheduledAt : liveNow + 140;
          const playPos = validLatest
            ? validLatest.position
            : anchorPos + Math.max(0, (sched - anchorTime) / 1000);
          await engine.syncPlay(sched, playPos, () => partyClient.serverNow());
          if (seq !== partyEventSeqRef.current || !partyCodeRef.current) return;
          partyClient.startEngineDriftCorrection(engine, sched, playPos);
        });
      } else {
        engine.pause('remote');
        partyClient.stopDriftCorrection();
        if (event.room?.currentTrack) {
          engine.prepareTrackForSync(event.room.currentTrack, event.room.playback?.position || 0);
        }
      }
    } else if (event.type === 'request_acoustic_chirp') {
      if (role === 'host') {
        const triggerAtServerMs = partyClient.serverNow() + 260;
        partyClient.sendAcousticPing(triggerAtServerMs);
        try {
          const Ctx = window.AudioContext || (window as any).webkitAudioContext;
          const ctx = engine.getWebAudioContext() || (Ctx ? new Ctx() : null);
          if (ctx) {
            if (ctx.state === 'suspended') ctx.resume().catch(() => {});
            const delaySec = Math.max(0.02, (triggerAtServerMs - partyClient.serverNow()) / 1000);
            const t0 = ctx.currentTime + delaySec;
            const osc = ctx.createOscillator();
            const g = ctx.createGain();
            osc.type = 'sine';
            osc.frequency.setValueAtTime(1850, t0);
            osc.frequency.exponentialRampToValueAtTime(3700, t0 + 0.045);
            g.gain.setValueAtTime(0.0001, t0);
            g.gain.exponentialRampToValueAtTime(0.45, t0 + 0.006);
            g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.045);
            osc.connect(g);
            g.connect(ctx.destination);
            osc.start(t0);
            osc.stop(t0 + 0.055);
          }
        } catch (_) {}
      }
      return;
    } else if (event.type === 'host_phase_beacon') {
      if (role === 'guest' && !(guestPersonalPauseRef.current && !partyClient.djDemocracy)) {
        const tr = event.track;
        if (tr && event.isPlaying && (engine.currentTrack?.id !== tr.id || !engine.isPlaying)) {
          // Do not abort or restart an active prepareTrackForSync for the same track
          if (engine.isPreparingTrack(tr.id)) {
            return;
          }
          const initialPos = event.position + Math.max(0, (partyClient.serverNow() - event.anchorServerTime) / 1000);
          const seq = ++partyEventSeqRef.current;
          engine.prepareTrackForSync(tr, initialPos).then(async () => {
            if (seq !== partyEventSeqRef.current || !partyCodeRef.current) return;
            // Re-sample latest room clock AFTER network load completes so stream buffering never introduces fixed lag
            const latest = partyClient.getLiveSnapshotTarget();
            const validLatest = latest && latest.track?.id === tr.id && latest.isPlaying ? latest : null;
            const sched = validLatest ? validLatest.scheduledAt : partyClient.serverNow() + 120;
            const targetPos = validLatest
              ? validLatest.position
              : event.position + Math.max(0, (sched - event.anchorServerTime) / 1000);
            await engine.syncPlay(sched, targetPos, () => partyClient.serverNow());
            if (seq !== partyEventSeqRef.current || !partyCodeRef.current) return;
            partyClient.startEngineDriftCorrection(engine, sched, targetPos);
          });
        } else if (!event.isPlaying && engine.isPlaying && !engine.isPreparingTrack()) {
          partyClient.stopDriftCorrection();
          engine.pause('remote');
        }
      }
      return;
    } else if (event.type === 'prepare_track' && event.track) {
      if (role === 'guest' && guestPersonalPauseRef.current && !partyClient.djDemocracy) {
        return;
      }
      partyClient.stopDriftCorrection();
      if (typeof event.queueIndex === 'number' && event.queueIndex >= 0) {
        engine.queueIndex = event.queueIndex;
        updateState({ queueIndex: event.queueIndex });
      }
      const seq = ++partyEventSeqRef.current;
      engine.prepareTrackForSync(event.track, event.position || 0).then(() => {
        if (seq !== partyEventSeqRef.current || !partyCodeRef.current) return;
        const rtt = Math.max(0, partyClient.lagMs);
        const minLeadMs = Math.max(550, Math.round(1.5 * rtt) + 45);
        partyClient.sendReadyAck(event.barrierId, minLeadMs);
      });
    } else if (event.type === 'peer_joined' && event.peer) {
      setPartyPeers((prev) => [...prev.filter((p) => p.id !== event.peer.id), event.peer]);
    } else if (event.type === 'peer_left' && event.peerId) {
      setPartyPeers((prev) => prev.filter((p) => p.id !== event.peerId));
    } else if (event.type === 'peer_updated' && event.peer) {
      setPartyPeers((prev) => prev.map((p) => (p.id === event.peer.id ? { ...p, ...event.peer } : p)));
    } else if (event.type === 'dj_democracy_changed') {
      // Clear any stale personal pause across mode switches so Host & Guests stay in lockstep
      guestPersonalPauseRef.current = false;
      showPartyToast(event.enabled ? 'DJ Democracy on • Guests can control' : 'DJ Democracy off • Host only', 'info');
    } else if (event.type === 'queue_synced') {
      if (Array.isArray(event.queue)) {
        engine.queue = [...event.queue];
        if (event.currentTrackIndex !== undefined) {
          engine.queueIndex = event.currentTrackIndex;
        }
        updateState({ queue: [...engine.queue], queueIndex: engine.queueIndex });
      }
    } else if (event.type === 'track_changed' && event.track) {
      if (role === 'guest' && guestPersonalPauseRef.current && !partyClient.djDemocracy) {
        return;
      }
      const scheduledAt = event.scheduledAt || (partyClient.serverNow() + 550);
      const position = event.position || 0;
      if (event.queueIndex !== undefined) {
        engine.queueIndex = event.queueIndex;
      }
      const seq = ++partyEventSeqRef.current;
      const startTracking = () => {
        if (seq !== partyEventSeqRef.current || !partyCodeRef.current) return;
        partyClient.startEngineDriftCorrection(engine, scheduledAt, position);
        if (role === 'host') {
          partyClient.attachHostOffsetListener(engine);
        }
      };
      engine.prepareTrackForSync(event.track, position).then(() => {
        if (seq !== partyEventSeqRef.current || !partyCodeRef.current) return;
        engine.syncPlay(scheduledAt, position, () => partyClient.serverNow()).then(startTracking);
      });
    } else if (event.type === 'error') {
      if (event.code === 'ROOM_NOT_FOUND') {
        showPartyToast(event.message || 'Party room not found', 'error');
        partyClient.disconnect();
        setPartyCode('');
        setIsPartyHost(false);
        setPartyPeers([]);
        engine.isPartyGuest = false;
        engine.setPartySyncMode(false);
        setPartyConnectionState('idle');
      } else if (event.code === 'DJ_DEMOCRACY_DISABLED') {
        showPartyToast(event.message || 'Only host can control playback', 'warning');
      } else {
        showPartyToast(event.message || 'Party connection error', 'error');
      }
    }

    // Respond to playback commands with atomic clock alignment (barrier triggers apply to Host + Guests; other commands apply to Guests + Host under DJ Democracy)
    const isBarrierTrigger = event.type === 'play_scheduled' && !!event.barrierId;
    const canControl = isBarrierTrigger || role === 'guest' || (role === 'host' && partyClient.djDemocracy);
    if (canControl) {
      if (role === 'guest' && guestPersonalPauseRef.current && !partyClient.djDemocracy) {
        if ((event.type === 'queue_update' || event.type === 'broadcast_queue') && event.track) {
          engine.addToQueue(event.track);
        }
        return;
      }
      const targetTrack = event.track || engine.currentTrack;
      if ((event.type === 'play_scheduled' || event.type === 'broadcast_play') && targetTrack) {
        const scheduledAt = event.scheduledAt || (partyClient.serverNow() + 550);
        const position = event.position !== undefined ? event.position : 0;
        const seq = ++partyEventSeqRef.current;
        const startTracking = () => {
          if (seq !== partyEventSeqRef.current || !partyCodeRef.current) return;
          partyClient.startEngineDriftCorrection(engine, scheduledAt, position);
          if (role === 'host') {
            partyClient.attachHostOffsetListener(engine);
          }
        };
        engine.prepareTrackForSync(targetTrack, position).then(() => {
          if (seq !== partyEventSeqRef.current || !partyCodeRef.current) return;
          engine.syncPlay(scheduledAt, position, () => partyClient.serverNow()).then(startTracking);
        });
      } else if (event.type === 'pause' || event.type === 'broadcast_pause') {
        partyClient.stopDriftCorrection();
        engine.pause('remote');
        if (typeof event.position === 'number') {
          engine.seekToTime(Math.max(0, event.position + engine.getEffectiveAudioTargetOffsetSeconds()));
        }
      } else if ((event.type === 'seek' || event.type === 'broadcast_seek') && event.position !== undefined) {
        const anchorTime = event.scheduledAt || partyClient.serverNow();
        partyClient.stopDriftCorrection();
        engine.seekToTime(Math.max(0, event.position + engine.getEffectiveAudioTargetOffsetSeconds()));
        if (engine.isPlaying) {
          partyClient.startEngineDriftCorrection(engine, anchorTime, event.position);
        }
      } else if ((event.type === 'queue_update' || event.type === 'broadcast_queue') && event.track) {
        if (role === 'host') {
          if (event.requestedBy) {
            engine.addToQueue(event.track);
            showPartyToast(`${event.requestedBy} queued "${event.track.title}"`, 'info');
          }
        } else {
          engine.addToQueue(event.track);
        }
      }
    } else if ((event.type === 'queue_update' || event.type === 'broadcast_queue') && event.track && role === 'host' && event.requestedBy) {
      engine.addToQueue(event.track);
      showPartyToast(`${event.requestedBy} queued "${event.track.title}"`, 'info');
    }
  }, [showPartyToast, updateState]);

  const handleStartHost = useCallback(async () => {
    const code = String(Math.floor(100000 + Math.random() * 900000));
    setPartyCode(code);
    setIsPartyHost(true);
    setPartyConnectionState('connecting');
    engine.isPartyGuest = false;
    engine.setPartySyncMode(true);

    try {
      await mediaNotificationService.startPartyServer();
    } catch (e) {
      console.warn('[Party] Could not start party server:', e);
    }

    // Host connects locally via loopback 127.0.0.1 since the embedded server
    // runs in the same process/device. Queue & state sync happen atomically inside room_state.
    partyClient.connect('127.0.0.1', 'host', code, makePartyEventHandler('host'));
  }, [makePartyEventHandler]);

  const handleJoinRoom = useCallback((code: string, ip?: string) => {
    engine.unlockFromUserGesture();
    setPartyCode(code);
    setIsPartyHost(false);
    setPartyConnectionState('connecting');
    engine.isPartyGuest = true;
    engine.setPartySyncMode(true);
    guestPersonalPauseRef.current = false;
    // Pause any local guest playback so guest syncs strictly to host playback state
    engine.pause('remote');
    partyClient.stopDriftCorrection();

    // Use the explicitly provided IP (from QR scan / keypad entry)
    // Don't fall back to window.location.hostname on Capacitor — it's localhost
    const targetHost = ip || '';

    partyClient.connect(targetHost, 'guest', code, makePartyEventHandler('guest'));
  }, [makePartyEventHandler]);

  // Auto-join room if ?party=CODE exists in URL (e.g. from scanned QR code) or deep link
  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const party = params.get('party');
      const hostFromUrl = params.get('ip') || params.get('host') || '';
      const portFromUrl = params.get('port') || '';
      if (party && /^\d{6}$/.test(party)) {
        const targetHost = hostFromUrl && portFromUrl && !hostFromUrl.includes(':') ? `${hostFromUrl}:${portFromUrl}` : hostFromUrl;
        setShowParty(true);
        handleJoinRoom(party, targetHost || undefined);
      }
    } catch (_) {}

    const onDeepLinkJoin = (ev: any) => {
      const { code, hostIp } = ev?.detail || {};
      if (code && /^\d{6}$/.test(code)) {
        setShowParty(true);
        handleJoinRoom(code, hostIp);
      }
    };
    window.addEventListener('veena:join_party_url', onDeepLinkJoin);
    return () => window.removeEventListener('veena:join_party_url', onDeepLinkJoin);
  }, [handleJoinRoom]);

  // PartyServer (0.0.0.0:8765) is started on demand in handleStartHost(); local loopback media uses LocalMediaServer.


  const handleNavigateTab = useCallback((
    tab: string,
    opts?: { searchQuery?: string; browseFilter?: BrowseTabId }
  ) => {
    if (tab === 'home' || tab === 'browse' || tab === 'library' || tab === 'search') {
      if (tab === 'search') {
        setSearchNavigation(value => value + 1);
        if (opts?.searchQuery) setSearchQueryState({ term: opts.searchQuery, nonce: Date.now() });
      }
      if (tab === 'browse' && opts?.browseFilter) {
        setBrowseFilterState({ filter: opts.browseFilter, nonce: Date.now() });
      }
      setActiveTab(tab);
    } else {
      setActiveTab('home');
    }
  }, []);

  useEffect(() => {
    if (!androidVolume || isAndroidTv) return;
    const subscription = LauncherShortcuts.addListener('shortcut', setLauncherShortcut);
    return () => { void subscription.then(listener => listener.remove()).catch(() => {}); };
  }, [androidVolume]);

  useEffect(() => {
    if (!playbackRestored) return;
    let active = true;
    void mediaNotificationService.consumePendingVoiceSearch().then((pending) => {
      if (active && pending) setVoicePlayRequest(pending);
    });
    return () => { active = false; };
  }, [playbackRestored]);

  const dismissModalsForVoice = useCallback((openFs: boolean) => {
    exitStandByMode(stateRef.current.manualStandBy);
    setArtistTrack(null);
    setShowQueue(false);
    setShowProfile(false);
    setShowParty(false);
    setShowQuality(false);
    setShowEqualizer(false);
    setShowSleepTimer(false);
    setShowAddToPlaylist(false);
    setFullscreen(openFs);
  }, [exitStandByMode]);

  useEffect(() => {
    if (!voicePlayRequest || !playbackRestored) return;
    const req = voicePlayRequest;
    setVoicePlayRequest(null);

    const seq = ++voicePlaySeqRef.current;
    if (req.action === 'searchOnly') {
      updateState({ isBuffering: false });
      const term = cleanVoiceQuery(req.query);
      dismissModalsForVoice(false);
      handleNavigateTab('search', term ? { searchQuery: term } : undefined);
      if (term) setSearchShortcutRequest(value => value + 1);
      return;
    }

    const cleaned = cleanVoiceQuery(req.query);
    const hasSpecificQuery = Boolean(cleaned || req.title || req.artist || req.album);

    // Empty / generic query ("Ok Google, play music on Veena"): resume active/saved queue when present.
    if (!hasSpecificQuery && engine.currentTrack) {
      if (req.openFullscreen) dismissModalsForVoice(true);
      if (req.autoplay) handlePlay(true);
      return;
    }

    void (async () => {
      updateState({ isBuffering: true });
      const resolved = await (req.focus==='mood'
        ? resolveMood(req.query, engine.quality,req.artist)
        : resolveVoiceSearchResults(req, engine.quality,undefined,req.focus==='artistMix'?engine.currentTrack??undefined:undefined)).catch(()=>null);
      if (seq !== voicePlaySeqRef.current) return;

      if (!resolved || !resolved.results.length) {
        updateState({ isBuffering: false });
        if(req.focus==='artistMix'){
          showPartyToast('No playable songs found for '+req.artist,'info');
          return;
        }
        if(req.focus==='mood'){
          showPartyToast('No matching songs available. Try another mood.','info');
          return;
        }
        const displayTerm = cleaned || req.title || req.artist || req.album || req.query;
        if (displayTerm) {
          showPartyToast(`Couldn't find "${displayTerm}"`, 'warning');
          if (req.autoplay) {
            dismissModalsForVoice(false);
            handleNavigateTab('search', { searchQuery: displayTerm });
          }
        } else {
          showPartyToast('No tracks available right now', 'warning');
        }
        return;
      }

      if (req.autoplay) {
        if (req.openFullscreen) dismissModalsForVoice(true);
        const collection = req.focus==='artistMix' || req.focus==='mood' || req.focus?.includes('album') || (req.album && !req.title);
        await handleSelectSearchResult(resolved.results[0], resolved.results, collection ? 'replace' : 'smart_insert', undefined, resolved.resolvedQuery);
      } else {
        const chosen = await buildTrack(resolved.results[0], engine.quality);
        if (seq !== voicePlaySeqRef.current) return;
        radioContext.current = resolved.resolvedQuery;
        engagedRadioTrack.current = null;
        radioSeed.current = chosen;
        engine.queue = [chosen];
        engine.queueIndex = 0;
        updateState({ queue: [chosen], queueIndex: 0, isBuffering: false });
        await engine.loadTrack(chosen, false);
      }
    })();
  }, [voicePlayRequest, playbackRestored, dismissModalsForVoice, handleNavigateTab, handlePlay, handleSelectSearchResult, showPartyToast, updateState]);

  useEffect(() => {
    if (!launcherShortcut || isLoadingLaunch) return;
    const { action } = launcherShortcut;
    if (action === 'needle' && !playbackRestored) return;
    setLauncherShortcut(null);

    if (action === 'needle' && engine.isPlaying) return;
    setFullscreen(false);
    setArtistTrack(null);
    setShowQueue(false);
    setShowProfile(false);
    setShowParty(false);
    setShowQuality(false);
    setShowEqualizer(false);
    setShowSleepTimer(false);
    setShowAddToPlaylist(false);
    if (action === 'dock') {
      enterStandByMode();
      return;
    }
    exitStandByMode(stateRef.current.manualStandBy);
    if (action === 'search') {
      handleNavigateTab('search');
      setSearchShortcutRequest(value => value + 1);
    } else if (action === 'playlists') {
      handleNavigateTab('library');
      setPlaylistShortcutRequest(value => value + 1);
    } else {
      handleNavigateTab('home');
      const track = engine.currentTrack;
      if (!track) return;
      if (playedTrackId.current === track.id || engine.isPartyGuest) {
        handlePlayRef.current();
      } else if (!readLauncherPosition()) {
        // Older installs have listening history but no position saved for this shortcut.
        void getHistory(1).then(([latest]) => {
          if (latest?.trackId === track.id && engine.currentTrack?.id === track.id && !engine.isPlaying) {
            handlePlayRef.current();
          }
        }).catch(() => {});
      }
    }
  }, [launcherShortcut, isLoadingLaunch, playbackRestored, enterStandByMode, exitStandByMode, handleNavigateTab]);

  const handleAddTrackToQueue = useCallback((track: Track) => {
    try {
      if (partyCodeRef.current && !isPartyHostRef.current && !partyClient.djDemocracy) {
        partyClient.requestAddQueue(track);
        showPartyToast(`Queued "${track.title}" on Host`, 'info');
        return;
      }
      engine.addToQueue(track, 'added');
      showPartyToast('Added to queue', 'info');
    } catch (e) { console.error(e); }
  }, [showPartyToast]);

  const handleAddTrackToLiked = useCallback(async (track: Track, addOnly = false) => {
    try {
      if (addOnly && likedIds.has(track.id)) {
        showPartyToast('Already in Liked Songs', 'info');
        return;
      }
      const liked = await handleToggleLikeTrack(track);
      showPartyToast(liked ? 'Added to Liked Songs' : 'Removed from Liked Songs', 'info');
    } catch (e) { console.error(e); }
  }, [handleToggleLikeTrack, likedIds, showPartyToast]);

  const handleAddResultToQueue = useCallback(async (result: SearchResult) => {
    try {
      const t = await buildTrack(result, engine.getActiveAudioTelemetry().quality);
      if (partyCodeRef.current && !isPartyHostRef.current && !partyClient.djDemocracy) {
        partyClient.requestAddQueue(t);
        showPartyToast(`Queued "${t.title}" on Host`, 'info');
        return;
      }
      engine.addToQueue(t, 'added');
      showPartyToast('Added to queue', 'info');
    } catch (e) { console.error(e); }
  }, [showPartyToast]);

  const handlePlayNextResult = useCallback(async (result: SearchResult) => {
    try {
      const t = await buildTrack(result, engine.getActiveAudioTelemetry().quality);
      if (partyCodeRef.current && !isPartyHostRef.current && !partyClient.djDemocracy) {
        partyClient.requestAddQueue(t);
        showPartyToast(`Queued "${t.title}" on Host`, 'info');
        return;
      }
      engine.playNext(t);
      showPartyToast('Playing next', 'info');
    } catch (e) { console.error(e); }
  }, [showPartyToast]);

  const pendingArtistPlayNext = useRef(new Set<string>());
  const handleArtistPlayNext = useCallback(async (result: SearchResult) => {
    const canEditQueue = !partyCodeRef.current || isPartyHostRef.current || partyClient.djDemocracy;
    const queuedIndex = engine.queue.findIndex((track, index) =>
      index > engine.queueIndex && track.id === result.id && track.queueOrigin === 'play_next',
    );
    if (canEditQueue && queuedIndex !== -1) {
      engine.removeFromQueue(queuedIndex);
      showPartyToast('Removed from Play Next', 'info');
      return;
    }
    if (pendingArtistPlayNext.current.has(result.id)) return;
    pendingArtistPlayNext.current.add(result.id);
    try {
      await handlePlayNextResult(result);
    } finally {
      pendingArtistPlayNext.current.delete(result.id);
    }
  }, [handlePlayNextResult, showPartyToast]);

  const handleAddResultToLiked = useCallback(async (result: SearchResult) => {
    try {
      const t = await buildTrack(result, engine.getActiveAudioTelemetry().quality);
      const liked = await handleToggleLikeTrack(t);
      showPartyToast(liked ? 'Added to Liked Songs' : 'Removed from Liked Songs', 'info');
    } catch (e) { console.error(e); }
  }, [handleToggleLikeTrack, showPartyToast]);

  const [voiceControl,setVoiceControl] = useState<{trackId:string;feature:'lyrics'|'karaoke';enabled:boolean}|null>(null);
  const toggleRadio = () => {
    const next = !radioEnabled.current;
    radioEnabled.current = next;
    radioGeneration.current++;
    radioRequest.current = null;
    setAutoplayRadio(next);
    if (!next) {
      setAutoplayLoading(false);
      const previous = engine.queue.slice(engine.queueIndex + 1)
        .filter(track => track.queueOrigin === 'autoplay')
        .flatMap(track => [track.id, buildSearchDedupKey(track), ...recordingAliases(track)]);
      if (previous.length) {
        const shown = [...new Set([...previousRadioBatch.current, ...previous])].slice(-512);
        previousRadioBatch.current = new Set(shown);
        try { localStorage.setItem('veena_radio_previous_batch', JSON.stringify(shown)); } catch {}
      }
      engine.clearUpcomingAutoplay();
    } else if (engine.currentTrack && (!partyCodeRef.current || isPartyHostRef.current)) {
      void refillRadio(engine.currentTrack, true);
    }
    try { localStorage.setItem('veena_autoplay_radio', String(next)); } catch {}
  };

  async function prepareAssistantSong(cmd:AssistantAction,signal?:AbortSignal,catalog?:'outside'|'different',spoken='') {
    const seq=++voicePlaySeqRef.current;
    const anchor=engine.currentTrack;
    const artistFollow=otherBySinger(spoken);
    const filmFollow=/(?:same|this|that) (?:film|movie|album)|इसी (?:फ़िल्म|फिल्म|मूवी)|isi (?:movie|film)/iu.test(spoken);
    const blocked:Track[]=(catalog||cmd.type==='namedArtist'||artistFollow||filmFollow)&&anchor?[anchor]:[];
    if(catalog==='outside'){
      const [liked,downloads,lists]=await Promise.all([getAllLikedTracks(),getAllOfflineTracks(),getAllPlaylists()]);
      blocked.push(...liked,...downloads,...lists.flatMap(l=>l.tracks));
    }
    const artistMix=cmd.type==='namedArtist';
    const eligible=(song:Track|SearchResult)=>allowVersion(spoken,song.title)&&
      (!(artistMix&&artistFollow&&song.vocalists?.length)||song.vocalists.some(v=>canonicalArtist(v)===canonicalArtist(cmd.name)))&&
      (!(catalog||artistMix||artistFollow||filmFollow||cmd.type==='mood')||(
        !musicSession.seen(song,artistMix||filmFollow)&&!radioExcluded.current.has(song.id)&&
        !recordingAliases(song).some(key=>radioExcluded.current.has(key))))&&
      !blocked.some(t=>sameRecording(t,song)||t.id===song.id);
    const discover=async()=>{
      const feed=await buildPersonalizedHomeFeed();
      if(signal?.aborted||seq!==voicePlaySeqRef.current)return null;
      const tracks=feed.recommendedTracks.filter(eligible);
      if(!tracks.length)return null;
      const song=tracks[Math.floor(Math.random()*Math.min(8,tracks.length))];
      return {title:songName(song.title,song.artist),play:()=>{
        if(seq!==voicePlaySeqRef.current||signal?.aborted)return false;
        handlePlayAlbum([song],'Recommended');return true;
      }};
    };
    const film=datedFilm(spoken);
    if(film&&!film.name)return null;
    if(cmd.type==='suggest'&&!film)return discover();
    if(cmd.type!=='mood'&&cmd.type!=='namedArtist'&&cmd.type!=='search'&&cmd.type!=='suggest')return null;
    const soundtrack=cmd.type==='search'?cmd.term.match(/^soundtrack (.+)$/i)?.[1]:undefined;
    const movie=movieSource(spoken,cmd.type==='search'?cmd.term:cmd.type==='namedArtist'?cmd.name:'');
    const source=artistMix?undefined:film?.name||soundtrack||movie||(cmd.type==='search'&&!artistFollow?musicSource(spoken):undefined);
    const checkVideo=!!(source&&(film||soundtrack||movie)&&localStorage.getItem('flare.enabled')==='1');
    let resolved=source?await resolveVoiceSearchResults({action:'playFromSearch',autoplay:true,openFullscreen:false,
      query:source,filmYear:film?.year,albumFirst:checkVideo,focus:film||soundtrack||movie?'soundtrack':'source'},engine.quality,signal):cmd.type==='mood'?await resolveMood(cmd.mood,engine.quality,undefined,signal):
      await resolveVoiceSearchResults({action:'playFromSearch',autoplay:true,openFullscreen:false,
        query:cmd.type==='namedArtist'?cmd.name:cmd.type==='search'?cmd.term:'',
        ...(cmd.type==='namedArtist'?{artist:cmd.name,focus:'artistMix'}:{})},engine.quality,signal,anchor??undefined,artistMix?eligible:undefined);
    if(seq!==voicePlaySeqRef.current||signal?.aborted)return null;
    if(!resolved?.results.length && source && checkVideo){
      const hit=await filmAudio(source,film?.year,(q,s)=>searchFilmVideos(q,s,true),async(text,metadata,abort)=>{
        const answer=await rankFilmAudio({text,context:JSON.stringify({metadata})},abort);
        return answer.actions.length?'':answer.reply;
      },signal);
      if(signal?.aborted||seq!==voicePlaySeqRef.current)return null;
      if(hit&&eligible(hit))return {title:songName(hit.title,hit.artist),confirmSeconds:hit.duration,play:()=>{
        if(seq!==voicePlaySeqRef.current)return false;
        void handleSelectSearchResult(hit,[hit],'smart_insert',undefined,source);
        return true;
      }};
      resolved=await resolveVoiceSearchResults({action:'playFromSearch',autoplay:true,openFullscreen:false,
        query:source,filmYear:film?.year,focus:'soundtrack'},engine.quality,signal);
      if(signal?.aborted||seq!==voicePlaySeqRef.current)return null;
    }
    let results=resolved?.results.filter(eligible);
    if(artistMix&&results?.length){
      const unique=new Set<string>();
      results=results.filter(t=>{
        const k=titleKey(t)||t.id;
        if(unique.has(k))return false;
        unique.add(k);return true;
      });
      const taste=await loadListeningTaste().catch(()=>null);
      if(signal?.aborted||seq!==voicePlaySeqRef.current)return null;
      if(taste){
        const ranked=rankDiscovery(results,taste);
        const preferred=new Set(ranked.map(r=>r.id));
        results=[...ranked,...results.filter(r=>!preferred.has(r.id))];
      }
    }
    if(!results?.length||!resolved)return catalog&&!source&&!artistMix&&!artistFollow&&cmd.type!=='mood'?discover():null;
    if(source && results.length>1){
      const choices=results.filter(t=>!engine.currentTrack||!sameRecording(engine.currentTrack,t));
      const selected=choices[Math.floor(Math.random()*choices.length)];
      if(selected)results.unshift(...results.splice(results.indexOf(selected),1));
    }
    const song=results[0];
    return {title:songName(song.title,song.artist),play:()=>{
      if(seq!==voicePlaySeqRef.current)return false;
      musicSession.expect(song.id,cmd.type==='namedArtist'?cmd.name:undefined);
      void handleSelectSearchResult(song,results,!catalog&&cmd.type==='search'?'smart_insert':'replace',undefined,resolved.resolvedQuery,cmd.type==='namedArtist'?cmd.name:undefined);
      return true;
    }};
  }

  function handleAssistant(plan:AssistantAction[]) {
    if(!plan.length||plan.filter(a=>a.type==='volume').length>1)return false;
    const track=engine.currentTrack;
    if(plan.some(a=>['pause','next','previous','resume','station','recent','liked','suggest','repeatList','artist','namedArtist','mood','search'].includes(a.type))){
      voicePlaySeqRef.current++;
      searchSelectSeq.current++;
      updateState({isBuffering:false});
    }
    const player=(feature:'lyrics'|'karaoke',enabled:boolean)=>{
      if(!track)return false;
      dismissModalsForVoice(true);
      setVoiceControl({trackId:track.id,feature,enabled});
      return true;
    };
    const execute=(cmd:AssistantAction):boolean=>{
      switch(cmd.type){
        case 'open':
          switch(cmd.name){
            case 'lyrics':return player('lyrics',true);
            case 'fullscreen':
              if(!track && !plan.some(a=>a.type==='search'||a.type==='mood'))return false;
              if(track)dismissModalsForVoice(true);
              break;
            case 'dock':case 'playlists':setLauncherShortcut({action:cmd.name});break;
            case 'queue':setShowQueue(true);break;
            case 'timer':setShowSleepTimer(true);break;
            case 'settings':dismissModalsForVoice(false);setShowProfile(true);break;
            case 'equalizer':setShowEqualizer(true);break;
            default:dismissModalsForVoice(false);handleNavigateTab(cmd.name);
          }
          break;
        case 'minimize':dismissModalsForVoice(false);break;
        case 'hideLyrics':return player('lyrics',false);
        case 'timer':sleepTimerService.setTimer(cmd.minutes);break;
        case 'seek':{
          const duration=engine.duration;
          if(!track || isLiveRadioTrack(track)||!Number.isFinite(duration)||duration<=0)return false;
          const ratio=cmd.ratio ?? ((cmd.absolute?0:engine.currentTime)+cmd.seconds)/duration;
          handleSeek(Math.min(1,Math.max(0,ratio)));
          break;
        }
        case 'mute':
          if(engine.muted!==cmd.enabled){engine.toggleMute();updateState({isMuted:engine.muted});}
          break;
        case 'repeat':
          for(let i=0;i<3 && engine.repeat!==cmd.mode;i++)engine.cycleRepeat();
          updateState({repeat:engine.repeat});break;
        case 'toggle':
          if(cmd.feature==='shuffle'){
            if(engine.shuffle!==cmd.enabled)engine.toggleShuffle();
            updateState({shuffle:engine.shuffle});
          }else if(cmd.feature==='spatial audio'){
            if(cmd.enabled&&!engine.getEqEnabled())engine.setEqualizerEnabled(true);
            engine.setSpatialExpansion(cmd.enabled?(engine.spatialAudio||4):0);
          }else if(/^(karaoke|कराओके)$/.test(cmd.feature)){
            if(!track||isLiveRadioTrack(track)||partyCodeRef.current)return false;
            return player('karaoke',cmd.enabled);
          }else if(radioEnabled.current!==cmd.enabled)toggleRadio();
          break;
        case 'refresh':
          if(!track||isLiveRadioTrack(track)||partyCodeRef.current&&!isPartyHostRef.current)return false;
          if(radioEnabled.current)toggleRadio();
          toggleRadio();break;
        case 'playlist':if(!track)return false;setShowAddToPlaylist(true);break;
        case 'like':
          if(!track)return false;
          if(likedIds.has(track.id)!==cmd.enabled)void handleToggleLikeTrack(track);
          break;
        case 'download':
          if(!track||isLiveRadioTrack(track))return false;
          void isTrackDownloaded(track.id).then(saved=>saved?undefined:downloadTrack(track))
            .catch(()=>showPartyToast('Download failed','warning'));
          break;
        case 'station':{
          const station=LIVE_RADIO_STATIONS.find(st=>st.name.toLowerCase().startsWith(cmd.name));
          if(!station)return false;
          handlePlaySingleTrack({...station,title:station.name,artist:station.genre,album:station.description,
            duration:0,source:'lossless',quality:'high',formatBadge:'LIVE'});
          break;
        }
        case 'recent':case 'liked':{
          const seq=++voicePlaySeqRef.current;
          void (cmd.type==='recent'?getRecentlyPlayed(30):getAllLikedTracks()).then(list=>{
            if(seq!==voicePlaySeqRef.current)return;
            if(list.length)handlePlayAlbum(list,cmd.type==='recent'?'Recently Played':'Liked Songs');
            else showPartyToast('No songs here yet','info');
          }).catch(()=>showPartyToast('Could not load songs','warning'));
          break;
        }
        case 'find':dismissModalsForVoice(false);handleNavigateTab('search',{searchQuery:cmd.term});break;
        case 'namedArtist':
          setVoicePlayRequest({action:'playFromSearch',query:cmd.name,artist:cmd.name,focus:'artistMix',
            autoplay:true,openFullscreen:plan.some(a=>a.type==='open'&&a.name==='fullscreen')});
          break;
        case 'artist':case 'mood':case 'search':{
          const artist=track?.artist.split(',')[0]?.trim();
          if(cmd.type==='artist'&&!artist)return false;
          const film=cmd.type==='search'?cmd.term.match(/^Soundtrack (.+)$/i)?.[1]:undefined;
          const query=cmd.type==='artist'?artist!:cmd.type==='mood'?
            cmd.mood:film||cmd.term;
          setVoicePlayRequest({action:'playFromSearch',query,artist:cmd.type==='artist'||cmd.type==='mood'&&cmd.refine?artist:undefined,focus:cmd.type==='artist'?'artistMix':cmd.type==='mood'?'mood':film?'soundtrack':undefined,
            autoplay:true,openFullscreen:plan.some(a=>a.type==='open'&&a.name==='fullscreen')});
          break;
        }
        case 'resume': handlePlay(true); break;
        case 'pause': handlePause(true); break;
        case 'next': handleNextTrack(); break;
        case 'previous': handlePrevTrack(); break;
        case 'tone': {
          if(!engine.getEqEnabled()){
            if(engine.bassBoost||engine.spatialAudio||engine.getEqGains().some(Boolean)){
              showPartyToast('Turn on Equalizer to use your saved settings first','info');
              return false;
            }
            engine.setEqualizerEnabled(true);
          }
          engine.applyEqPreset('custom',tune(engine.getEqGains(),cmd));
          window.dispatchEvent(new Event('veena-tone-change'));
          break;
        }
        case 'volume': {
          const lower=['down','kam','कम'].includes(cmd.value);
          const numeric=/^[+-]?(100|\d{1,2})$/.test(cmd.value);
          const relative=/^[+-]/.test(cmd.value);
          const amount=numeric?Number(cmd.value):undefined;
          const target=numeric&&!relative?Number(cmd.value)/100:lower?0:1;
          if(androidVolume){
            if(changingVolume.current)return false;
            const stamp=latestVolumeAt.current=performance.now();
            void NativeMediaNotification.setMediaVolume({level:target,voice:true,lower,amount,relative}).then(({level})=>{
              if(latestVolumeAt.current!==stamp)return;
              controlVolume.current=level;
              updateState({volume:level});
              if((numeric&&!relative&&target>level+.04)||(!numeric&&!lower&&level>=.6))
                showPartyToast('Use the volume slider to go higher','info');
            }).catch(()=>showPartyToast('Use your phone’s volume buttons','info'));
          }else{
            const current=controlVolume.current;
            const requested=amount===undefined?current+(lower?-.04:.04):(relative?current:0)+amount/100;
            changePlaybackVolume(Math.max(0,Math.min(requested,Math.max(.6,current))));
          }
          break;
        }
        case 'repeatList':
          const repeatSeq=voicePlaySeqRef.current;
          void getHistory(1000).then(rows=>{
            if(repeatSeq!==voicePlaySeqRef.current)return;
            const list=onRepeat(rows,likedIds);
            if(list.length)handlePlayAlbum(list,'On Repeat');
            else showPartyToast('On Repeat needs more listening history','info');
          }).catch(()=>showPartyToast('Could not load On Repeat','warning'));
          break;
        case 'suggest': {
          const upcoming = engine.queue.slice(engine.queueIndex+1).filter(t=>t.queueOrigin==='autoplay');
          if (upcoming.length) {
            selectQueuedTrack(engine.queue.indexOf(upcoming[Math.floor(Math.random()*upcoming.length)]));
          } else {
            const seq = ++voicePlaySeqRef.current;
            void buildPersonalizedHomeFeed().then(feed=>{
              if(seq!==voicePlaySeqRef.current)return;
              const picks=feed.recommendedTracks.filter(t=>t.id!==engine.currentTrack?.id);
              if(picks.length)handlePlaySingleTrack(picks[Math.floor(Math.random()*picks.length)]);
              else showPartyToast('No recommendations available yet','info');
            }).catch(()=>showPartyToast('Couldn’t find a recommendation','warning'));
          }
          break;
        }
      }
      return true;
    };
    return plan.every(execute);
  }

  const handleSplashLoaded = useCallback(() => setIsLoadingLaunch(false), []);

  return (
      <div
        className="flex h-full w-full max-w-full overflow-hidden bg-black text-white selection:bg-[#FA2D48]/30"
      >
      {/* ========================================================= */}
      {/* 1. macOS APPLE MUSIC DESKTOP SIDEBAR */}
      {/* ========================================================= */}
      <aside
        className={cn(
          'hidden lg:flex flex-col w-64 bg-[#0D0D10] border-r border-white/[0.08] p-5 flex-shrink-0 select-none justify-between',
          (isStandByActive || fullscreen) && 'invisible pointer-events-none veena-occluded'
        )}
      >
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
                    handleNavigateTab(item.id);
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
              <AvatarIcon id={userAvatar} name={sidebarDisplayName} />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <p className="text-white text-xs font-bold truncate">
                  {sidebarDisplayName}
                </p>
                {availableUpdate?.status === 'update_available' && (
                  <span className="w-2 h-2 rounded-full bg-[#FA2D48] flex-shrink-0" title={`Update v${availableUpdate.latestVersion} available`} />
                )}
              </div>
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
              title={isSyncActive ? 'Veena Sync Live' : 'Veena Sync Party Mode'}
            >
              <span className={cn('flex flex-col items-center gap-1', isSyncActive && 'veena-sync-text-glow')}>
                <Radio size={14} className={isSyncActive ? '' : 'text-[#FA2D48]/80'} />
                <span>Sync</span>
              </span>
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
      <div
        className={cn(
          'flex-1 flex flex-col min-w-0 h-full relative overflow-hidden bg-black',
          (isStandByActive || fullscreen || showQueue) && 'invisible pointer-events-none veena-occluded'
        )}
      >
        {/* Mobile / Compact Top Bar */}
        <header
          className="flex lg:hidden items-center justify-between px-3 sm:px-5 py-2.5 sm:py-3 short-land:py-1.5 bg-black/80 backdrop-blur-md sticky top-0 z-30 transform-gpu"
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
              className="flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 rounded-full bg-white/[0.1] border border-white/25 text-white/85 shadow-[0_6px_20px_rgba(0,0,0,0.45),inset_0_1px_1.5px_rgba(255,255,255,0.45),inset_0_-1px_1px_rgba(255,255,255,0.1)] active:scale-95 transition-transform"
              aria-label={isSyncActive ? 'Veena Sync Live' : 'Veena Sync'}
            >
              <span className={cn('inline-flex items-center gap-1.5', isSyncActive && 'veena-sync-text-glow')}>
                <Radio size={13} className={isSyncActive ? '' : 'text-[#FA2D48]/80'} />
                <span className="text-xs font-semibold">Sync</span>
              </span>
            </button>
            <button
              onClick={() => {
                hapticSelection();
                setShowEqualizer(true);
              }}
              className="w-9 h-9 rounded-full bg-white/[0.1] border border-white/25 flex items-center justify-center text-white/90 active:text-white shadow-[0_6px_20px_rgba(0,0,0,0.45),inset_0_1px_1.5px_rgba(255,255,255,0.45),inset_0_-1px_1px_rgba(255,255,255,0.1)] active:scale-95 transition-transform"
              aria-label="Graphic Equalizer"
            >
              <SlidersHorizontal size={14} />
            </button>
            <button
              onClick={() => {
                hapticSelection();
                setShowProfile(true);
              }}
              className="relative w-9 h-9 rounded-full bg-white/[0.1] border border-white/25 flex items-center justify-center text-white/90 hover:text-white shadow-[0_6px_20px_rgba(0,0,0,0.45),inset_0_1px_1.5px_rgba(255,255,255,0.45),inset_0_-1px_1px_rgba(255,255,255,0.1)] active:scale-95 transition-transform flex-shrink-0"
              aria-label="Settings & Profile"
              title="Settings"
            >
              <Settings size={15} />
              {availableUpdate?.status === 'update_available' && (
                <span className="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-[#FA2D48] ring-2 ring-black" />
              )}
            </button>
          </div>
        </header>

        {/* Dynamic Route Content (Kept mounted to preserve scroll, search state & feed cache) */}
        <main className="flex-1 min-h-0 relative overflow-hidden">
          <div className={activeTab === 'home' ? 'h-full' : 'hidden'}>
            <MemoHomeExplore
              onPlayTrack={handlePlaySingleTrack}
              onPlayAlbum={handlePlayAlbum}
              onNavigateTab={handleNavigateTab}
              currentTrackId={playerState.currentTrack?.id}
              isPlaying={playerState.isPlaying}
              quality={playerState.quality}
              likedIds={likedIds}
              onAddToQueue={handleAddTrackToQueue}
              onAddToLiked={handleAddTrackToLiked}
            />
          </div>

          <div className={activeTab === 'browse' ? 'h-full' : 'hidden'}>
            <Suspense fallback={null}>
              <BrowseView
                onPlayTrack={handlePlaySingleTrack}
                onPlayAlbum={handlePlayAlbum}
                quality={playerState.quality}
                currentTrackId={playerState.currentTrack?.id}
                initialFilter={browseFilterState}
              />
            </Suspense>
          </div>

          {Capacitor.getPlatform() === 'android' && <HandsFree
                screenName={isStandByActive?'dock':showQueue?'queue':fullscreen?'fullscreen':activeTab}
                autoQueue={autoplayRadio}
                onCollection={({tracks,label,pick})=>{
                  if(!tracks.length||(partyCodeRef.current&&!isPartyHostRef.current&&!partyClient.djDemocracy)||Date.now()-lastTrackClickTime.current<300)return false;
                  voicePlaySeqRef.current++;searchSelectSeq.current++;
                  handlePlayAlbum(tracks,label,undefined,pick.source);return true;
                }}
                onCommand={handleAssistant} onPrepare={prepareAssistantSong}
          />}

          <div className={activeTab === 'search' ? 'h-full' : 'hidden'}>
            <Suspense fallback={null}>
              <SearchExplore
                visible={activeTab === 'search' && !fullscreen && !isStandByActive && !showQueue && !anyModalActive}
                quality={playerState.quality}
                currentTrackId={playerState.currentTrack?.id}
                initialQuery={searchQueryState}
                navigationRequest={searchNavigation}
                focusRequest={searchShortcutRequest}
                onSelectTrack={(result, list, mode, query) => handleSelectSearchResult(result, list, mode, undefined, query)}
                onPlayAlbum={handlePlayAlbum}
                onAddToQueue={handleAddResultToQueue}
                onPlayNext={handlePlayNextResult}
                onAddToLiked={handleAddResultToLiked}
                className="h-full"
              />
            </Suspense>
          </div>

          <div className={activeTab === 'library' ? 'h-full' : 'hidden'}>
            <Suspense fallback={null}>
              <PlaylistView
                playlistRequest={playlistShortcutRequest}
                onPlayTracks={handlePlayAlbum}
                onPlayTrack={handlePlaySingleTrack}
                currentTrackId={playerState.currentTrack?.id}
                className="h-full"
              />
            </Suspense>
          </div>
        </main>

        {/* ========================================================= */}
        {/* 3. MOBILE APPLE MUSIC 4-TAB DOCK (Liquid Glass) */}
        {/* ========================================================= */}
        <nav
          className="flex lg:hidden z-50 fixed bottom-0 left-0 right-0 backdrop-blur-md backdrop-saturate-150 transform-gpu px-1 sm:px-3 border-t border-white/[0.12] shadow-[inset_0_1px_1px_rgba(255,255,255,0.14)] short-land:!h-[calc(3rem+env(safe-area-inset-bottom,0px))]"
          style={{
            backgroundColor: 'rgba(7, 7, 10, 0.88)',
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
                  handleNavigateTab(tab.id);
                }}
                className={cn(
                  'flex-1 min-w-0 flex flex-col items-center justify-center gap-0.5 py-1 px-0.5 transition-all bg-transparent border-0 select-none',
                  isActive ? 'text-[#FA2D48]' : 'text-white/55 hover:text-white/80'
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
        onVolumeChange={changePlaybackVolume}
        onToggleMute={() => { engine.toggleMute(); updateState({ isMuted: !playerState.isMuted }); }}
        onToggleShuffle={() => { engine.toggleShuffle(); updateState({ shuffle: !playerState.shuffle }); }}
        onCycleRepeat={() => { engine.cycleRepeat(); updateState({ repeat: engine.repeat }); }}
        onExpandPlayer={() => setFullscreen(true)}
        onOpenQueue={() => setShowQueue(true)}
        onOpenQuality={() => setShowQuality(true)}
        className={cn((isStandByActive || fullscreen || showQueue) && 'invisible pointer-events-none veena-occluded')}
      />

      {/* ========================================================= */}
      {/* 5. FULLSCREEN NOW PLAYING SHEET & LAZY MODALS             */}
      {/* ========================================================= */}
      <Suspense fallback={null}>
        {fullscreen && (
          <FullscreenPlayer
            voiceControl={voiceControl}
            onVoiceHandled={() => setVoiceControl(null)}
            state={playerState}
            analyser={analyser}
            lyrics={lyrics}
            isLoadingLyrics={isLoadingLyrics}
            lyricOffsetSec={lyricOffsetSec}
            onChangeLyricOffset={offset => {
              const id = playerState.currentTrack?.id;
              if (!id || id !== engine.currentTrack?.id) return;
              setLyricOffsetSec(offset);
              saveChoice(id, {...lyricChoice(id), offset});
            }}
            lyricDisplay={lyricDisplay}
            manualLyrics={manualLyrics}
            onDisplayChange={view => {
              const id = playerState.currentTrack?.id;
              if (!id || id !== engine.currentTrack?.id) return;
              setLyricDisplay(view);
              if (manualLyrics) saveChoice(id, {lines: sourceLyrics, offset: lyricOffsetSec, view});
              else {
                saveDisplay(view);
                const track = playerState.currentTrack;
                // Keep the current text visible while looking for a native-script version.
                if (track) {
                  lyricsRequest.current?.abort();
                  const request = new AbortController();
                  lyricsRequest.current = request;
                  setIsLoadingLyrics(false);
                  void fetchLyricsForTrack(track, request.signal).then(lines => {
                    if (!request.signal.aborted && engine.currentTrack?.id === track.id && lines.length) setLyrics(lines);
                  }).catch(() => {});
                }
              }
            }}
            onResetLyrics={() => {
              const track = playerState.currentTrack;
              if (!track || track.id !== engine.currentTrack?.id) return;
              saveChoice(track.id, null);
              setLyrics([]);
              loadTrackLyrics(track);
            }}
            onRequestLyrics={loadTrackLyrics}
            onApplyLyrics={handleApplyLyricLines}
            canRestoreQueue={!!stashedMusicQueue?.queue?.length}
            onRestoreQueue={handleRestoreStashedQueue}
            isLiked={playerState.currentTrack ? likedIds.has(playerState.currentTrack.id) : false}
            occluded={showQueue || showParty || showEqualizer || showQuality || showSleepTimer || showAddToPlaylist || showProfile || !!artistTrack}
            onClose={() => { closeArtist(); setFullscreen(false); }}
            onPlay={handlePlay}
            onPause={handlePause}
            onNext={handleNextTrack}
            onPrev={handlePrevTrack}
            onSeek={handleSeek}
            onVolumeChange={changePlaybackVolume}
            onToggleMute={() => { engine.toggleMute(); updateState({ isMuted: !playerState.isMuted }); }}
            onToggleShuffle={() => { engine.toggleShuffle(); updateState({ shuffle: !playerState.shuffle }); }}
            onCycleRepeat={() => { engine.cycleRepeat(); updateState({ repeat: engine.repeat }); }}
            onToggleLike={handleToggleLike}
            onOpenQueue={() => setShowQueue(true)}
            onOpenArtist={setArtistTrack}
            onOpenQuality={() => setShowQuality(true)}
            onOpenEqualizer={() => setShowEqualizer(true)}
            onOpenParty={() => setShowParty(true)}
            isPartyActive={isSyncActive}
            onOpenSleepTimer={() => setShowSleepTimer(true)}
            onOpenAddToPlaylist={() => setShowAddToPlaylist(true)}
            onOpenStandBy={enterStandByMode}
            onDownloadTrack={handleDownloadCurrent}
            isDownloaded={isCurrentDownloaded}
            downloadProgress={downloadProgress}
          />
        )}

        {fullscreen && artistTrack && (
          <CollectionDetailModal
            collection={null}
            artistSource={artistTrack}
            currentTrackId={playerState.currentTrack?.id}
            quality={playerState.quality}
            onPlayTracks={(tracks, title, artwork) => {
              closeArtist();
              handlePlayAlbum(tracks, title, artwork);
            }}
            onPlayTrack={(result) => {
              void handleSelectSearchResult(
                result, undefined, 'smart_insert', result.id === artistTrack.id ? artistTrack : undefined,
              );
            }}
            onPlayNext={handleArtistPlayNext}
            playNextTrackIds={new Set(
              (!partyCode || isPartyHost || partyClient.djDemocracy ? playerState.queue.slice(playerState.queueIndex + 1) : [])
                .filter((track) => track.queueOrigin === 'play_next')
                .map((track) => track.id),
            )}
            onClose={closeArtist}
          />
        )}

        {showQuality && (
          <QualitySelectorModal
            currentQuality={playerState.quality}
            currentLosslessHz={playerState.losslessHz}
            supportedSampleRates={supportedSampleRates}
            activeTelemetry={engine.getActiveAudioTelemetry()}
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
            hostIp={partyClient.currentHostIp}
            connectionState={partyConnectionState}
            currentTrack={playerState.currentTrack}
            isPlaying={playerState.isPlaying}
            isBuffering={playerState.isBuffering}
            progress={playerState.progress}
            onPlay={handlePlay}
            onPause={handlePause}
            onNextTrack={handleNextTrack}
            onPrevTrack={handlePrevTrack}
            onSeek={handleSeek}
            onStartHost={handleStartHost}
            onJoinRoom={handleJoinRoom}
            onStopParty={() => {
              const wasGuest = !isPartyHostRef.current || engine.isPartyGuest;
              partyEventSeqRef.current += 1;
              guestPersonalPauseRef.current = false;
              partyClient.disconnect();
              setPartyCode('');
              setIsPartyHost(false);
              engine.isPartyGuest = false;
              engine.setPartySyncMode(false);
              setPartyPeers([]);
              setPartyConnectionState('idle');
              if (wasGuest) {
                engine.pause('remote');
              }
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
            onOpenUpdate={(info) => {
              setAvailableUpdate(info);
              setShowProfile(false);
              setShowUpdateModal(true);
            }}
            onOpenStandBy={enterStandByMode}
            onRestoreComplete={() => {
              getAllLikedTrackIds().then(setLikedIds);
              setShowProfile(false);
            }}
          />
        )}

        {showUpdateModal && availableUpdate?.status === 'update_available' && (
          <UpdateModal
            updateInfo={availableUpdate}
            onLater={() => {
              try {
                sessionStorage.setItem('veena_update_deferred_ver', availableUpdate.latestVersion);
              } catch {}
              setShowUpdateModal(false);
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
            onVolumeChange={changePlaybackVolume}
            onToggleShuffle={() => { engine.toggleShuffle(); updateState({ shuffle: !playerState.shuffle }); }}
            onCycleRepeat={() => { engine.cycleRepeat(); updateState({ repeat: engine.repeat }); }}
            onOpenSleepTimer={() => setShowSleepTimer(true)}
            onToggleLike={handleToggleLike}
            isLiked={playerState.currentTrack ? likedIds.has(playerState.currentTrack.id) : false}
            onClose={() => exitStandByMode(manualStandBy)}
          />
        )}

        {showQueue && (
          <QueueDrawer
            queue={playerState.queue.length ? playerState.queue : engine.queue}
            queueIndex={playerState.queueIndex ?? engine.queueIndex}
            isPlaying={playerState.isPlaying}
            autoplayRadio={autoplayRadio}
            autoplayLoading={autoplayLoading}
            onToggleAutoplayRadio={toggleRadio}
            onSelectTrack={selectQueuedTrack}
            onRemoveTrack={(i) => {
              if (partyCodeRef.current && !isPartyHostRef.current && !partyClient.djDemocracy) {
                showPartyToast('Host locked controls', 'warning');
                return;
              }
              const track = engine.queue[i];
              if (track) excludeFromRadio([track]);
              engine.removeFromQueue(i);
              if (partyCodeRef.current && (isPartyHostRef.current || partyClient.djDemocracy)) {
                partyClient.syncQueue(engine.queue, engine.queueIndex);
              }
            }}
            onMoveTrack={(from, to) => {
              if (from === to) return;
              if (partyCodeRef.current && !isPartyHostRef.current && !partyClient.djDemocracy) {
                showPartyToast('Host locked controls', 'warning');
                return;
              }
              engine.moveQueueTrack(from, to);
              if (partyCodeRef.current && (isPartyHostRef.current || partyClient.djDemocracy)) {
                partyClient.syncQueue(engine.queue, engine.queueIndex);
              }
            }}
            onClearQueue={() => {
              if (partyCodeRef.current && !isPartyHostRef.current && !partyClient.djDemocracy) {
                showPartyToast('Host locked controls', 'warning');
                return;
              }
              excludeFromRadio(engine.queue.slice(engine.queueIndex + 1));
              engine.clearUpNext();
              if (partyCodeRef.current && (isPartyHostRef.current || partyClient.djDemocracy)) {
                partyClient.syncQueue(engine.queue, engine.queueIndex);
              }
            }}
            onSaveAsPlaylist={async () => {
              const queueTracks = [...engine.queue];
              const active = engine.currentTrack;
              if (active && !queueTracks.some((t) => t.id === active.id)) {
                queueTracks.unshift(active);
              }
              if (queueTracks.length === 0) return false;
              if (savedQueuePlaylistId) {
                await deletePlaylist(savedQueuePlaylistId);
                setSavedQueuePlaylistId(null);
                hapticLight();
                return false;
              } else {
                const now = new Date();
                const dateStr = now.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
                const timeStr = now.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
                const leadSong = (active?.title || queueTracks[0]?.title || 'Queue').trim();
                const newPlId = 'pl_queue_' + Date.now();
                const newPl: Playlist = {
                  id: newPlId,
                  title: `${leadSong} · ${dateStr}, ${timeStr}`,
                  description: `${queueTracks.length} tracks · Saved from Queue (${dateStr} ${timeStr})`,
                  artworkUrl: active?.artworkUrl || queueTracks[0]?.artworkUrl || VEENA_DEFAULT_ARTWORK,
                  tracks: queueTracks,
                  createdAt: Date.now(),
                  updatedAt: Date.now(),
                };
                await savePlaylist(newPl, { allowAutoSuffix: true });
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
      </Suspense>

      {/* Floating Dynamic Island Toast for Party & System Announcements */}
      {typeof document !== 'undefined' && partyToast && createPortal(
        <div className="fixed top-8 left-1/2 z-[9999] w-max max-w-[calc(100vw-24px)] flex items-center gap-2.5 px-4 py-2 rounded-[20px] bg-[#121218]/95 backdrop-blur-3xl border border-white/20 shadow-[0_16px_40px_rgba(0,0,0,0.9),inset_0_1px_1px_rgba(255,255,255,0.25)] veena-toast-in pointer-events-none">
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
          <span className="text-xs font-medium text-white tracking-tight leading-snug line-clamp-2 min-w-0">
            {partyToast.text}
          </span>
        </div>,
        document.body
      )}

      {/* Launch Loading Screen */}
      {/* Launch Loading Screen */}
      {isLoadingLaunch && (
        <LoadingScreen onLoaded={handleSplashLoaded} />
      )}
    </div>
  );
}
