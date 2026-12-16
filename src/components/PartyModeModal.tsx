import React, { useState, useEffect, useRef, useCallback } from 'react';
import QRCode from 'qrcode';
import jsQR from 'jsqr';
import {
  X, Radio, Wifi, WifiOff, Users, Copy, Check, ExternalLink, QrCode,
  Camera, CameraOff, AlertTriangle, AlertCircle, ArrowLeft, KeyRound, Sparkles,
  RefreshCw, Crown, Edit3, Volume2, Music2, LogOut, Disc, Lock, Play, Pause, SkipBack, SkipForward,
  Sliders, Headphones, Speaker, Bluetooth, ShieldCheck, ToggleLeft, ToggleRight, RotateCcw, Loader2, Activity, ChevronDown
} from 'lucide-react';
import { App as CapApp } from '@capacitor/app';
import { cn } from '@/lib/utils';
import { Capacitor } from '@capacitor/core';
import type { PartyPeer, Track } from '@/types/music';
import { hapticMedium, hapticSuccess, hapticError, hapticSelection, hapticImpact, hapticLight, hapticKeyTick } from '@/services/haptics';
import { registerBackHandler } from '@/services/backHandler';
import { mediaNotificationService } from '@/services/mediaNotification';
import { partyClient } from '@/services/partySync';
import { vLock, type AudioRouteType } from '@/services/vLock';
import { engine } from '@/services/audioEngine';
import { usePlaybackProgress } from '@/services/playbackProgress';
import CachedImage from '@/components/ui/CachedImage';
import MusicalWaves from '@/components/ui/MusicalWaves';
import MarqueeText from '@/components/ui/MarqueeText';

interface PartyModeModalProps {
  isHost: boolean;
  roomCode: string;
  peers: PartyPeer[];
  hostIp?: string;
  connectionState?: string;
  currentTrack?: Track | null;
  isPlaying?: boolean;
  isBuffering?: boolean;
  progress?: number;
  onPlay?: () => void;
  onPause?: () => void;
  onNextTrack?: () => void;
  onPrevTrack?: () => void;
  onSeek?: (ratio: number) => void;
  onStartHost: () => void;
  onJoinRoom: (code: string, hostIp?: string) => void;
  onStopParty: () => void;
  onClose: () => void;
  lagMs?: number;
  driftMs?: number;
}

function RealQrCodeDisplay({ url, size = 150 }: { url: string; size?: number }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !url) return;

    QRCode.toCanvas(canvas, url, {
      width: size,
      margin: 1.5,
      color: {
        dark: '#000000',
        light: '#FFFFFF',
      },
      errorCorrectionLevel: 'M',
    }).catch((err) => console.error('[VEENA QR Code Error]', err));
  }, [url, size]);

  return (
    <div className="p-2.5 rounded-2xl bg-white shadow-xl inline-flex items-center justify-center">
      <canvas
        ref={canvasRef}
        width={size}
        height={size}
        className="rounded-lg block"
        aria-label={`Real QR code for join url: ${url}`}
      />
    </div>
  );
}

export interface ScannedPartyInfo {
  code: string;
  hostIp?: string;
}

function extractPartyInfo(raw: string): ScannedPartyInfo | null {
  const clean = raw.trim();
  if (/^\d{6}$/.test(clean)) return { code: clean };
  try {
    const url = new URL(clean);
    const code = url.searchParams.get('party');
    const hostFromParam = url.searchParams.get('host');
    if (code && /^\d{6}$/.test(code)) {
      return { code, hostIp: hostFromParam || url.hostname };
    }
  } catch (_) {}
  const match = clean.match(/party=(\d{6})/);
  if (match) return { code: match[1] };
  return null;
}

export default function PartyModeModal({
  isHost,
  roomCode,
  peers,
  hostIp,
  connectionState = 'idle',
  currentTrack,
  isPlaying = false,
  isBuffering = false,
  progress = 0,
  onPlay,
  onPause,
  onNextTrack,
  onPrevTrack,
  onSeek,
  onStartHost,
  onJoinRoom,
  onStopParty,
  onClose,
  lagMs = 0,
  driftMs = 0,
}: PartyModeModalProps) {
  // Session Modes: 'menu' | 'hosting' | 'joining' | 'guest_session'
  const [mode, setMode] = useState<'menu' | 'hosting' | 'joining' | 'guest_session'>(() => {
    if (roomCode) {
      return isHost ? 'hosting' : 'guest_session';
    }
    return 'menu';
  });

  const [joinCode, setJoinCode] = useState('');
  const [manualHostIp, setManualHostIp] = useState('');
  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const hasLiveCamera = typeof navigator !== 'undefined' && !!navigator.mediaDevices && typeof navigator.mediaDevices.getUserMedia === 'function';
  const [joinTab, setJoinTab] = useState<'camera' | 'keypad'>(hasLiveCamera ? 'camera' : 'keypad');
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [isScanning, setIsScanning] = useState(false);
  const [isWifiOnline, setIsWifiOnline] = useState(true);
  const [detectedIp, setDetectedIp] = useState<string>('');
  const [networkDetails, setNetworkDetails] = useState<{
    ip: string;
    wifiIp?: string;
    hotspotIp?: string;
    networkType: 'wifi' | 'hotspot' | 'cellular' | 'none';
    isWifiOrHotspotActive: boolean;
  }>({
    ip: '',
    wifiIp: '',
    hotspotIp: '',
    networkType: 'none',
    isWifiOrHotspotActive: false,
  });
  const [preferredNetMode, setPreferredNetMode] = useState<'wifi' | 'hotspot'>('wifi');
  const [isVerifying, setIsVerifying] = useState(false);
  const [joinError, setJoinError] = useState<string | null>(null);
  const [shakeError, setShakeError] = useState(false);

  // User Management: Nickname
  const [userName, setUserName] = useState<string>(() => {
    try {
      return localStorage.getItem('veena_party_user_name') || 'Listener';
    } catch (_) {
      return 'Listener';
    }
  });
  const [isEditingName, setIsEditingName] = useState(false);
  const [nameInput, setNameInput] = useState(userName);

  const handleSaveName = () => {
    const trimmed = nameInput.trim();
    if (trimmed) {
      setUserName(trimmed);
      try {
        localStorage.setItem('veena_party_user_name', trimmed);
        localStorage.setItem('veena_profile_display_name', trimmed);
        window.dispatchEvent(new CustomEvent('veena_profile_name_changed'));
      } catch (_) {}
      partyClient.updateName(trimmed);
      hapticSuccess();
    }
    setIsEditingName(false);
  };

  useEffect(() => {
    try {
      const saved = localStorage.getItem('veena_party_user_name');
      if (saved && saved.trim() && saved !== 'Listener' && !saved.startsWith('Android #') && !saved.startsWith('Windows #')) {
        setUserName(saved.trim());
        setNameInput(saved.trim());
        return;
      }
    } catch (_) {}

    mediaNotificationService.getDeviceName().then((devName) => {
      if (devName && devName.trim()) {
        const cleanName = devName.trim();
        setUserName(cleanName);
        setNameInput(cleanName);
        try {
          localStorage.setItem('veena_party_user_name', cleanName);
        } catch (_) {}
      }
    }).catch(() => {});
  }, []);

  // V-Lock Hardware Latency & Arbitration state
  const [audioRoute, setAudioRoute] = useState<AudioRouteType>('speaker');
  const [manualOffset, setManualOffset] = useState<number>(() => vLock.manualOffset);
  const [totalCompMs, setTotalCompMs] = useState<number>(() => vLock.totalCompensationMs);
  const [isDjDemocracy, setIsDjDemocracy] = useState<boolean>(() => partyClient.djDemocracy);
  const [liveStats, setLiveStats] = useState<{ lag: number; drift: number }>({ lag: lagMs, drift: driftMs });
  const [showDiagnostics, setShowDiagnostics] = useState(false);
  const [diag, setDiag] = useState(() => partyClient.getSyncDiagnostics(engine));

  useEffect(() => {
    let cancelled = false;
    let routeInFlight = false;
    const checkRoute = async () => {
      if (routeInFlight || cancelled) return;
      routeInFlight = true;
      try {
        const res = await mediaNotificationService.getAudioOutputRoute();
        if (!cancelled && res && res.route) {
          setAudioRoute(res.route as AudioRouteType);
          vLock.setNativeAudioTelemetry({
            route: res.route as AudioRouteType,
            deviceName: res.deviceName,
            defaultLatencyMs: res.defaultLatencyMs,
            nativeHalLatencyMs: res.nativeHalLatencyMs,
            sampleRateHz: res.sampleRateHz,
            framesPerBuffer: res.framesPerBuffer,
            bufferFrameMs: res.bufferFrameMs,
          });
          setManualOffset(vLock.manualOffset);
        }
      } catch (_) {} finally {
        routeInFlight = false;
      }
      if (!cancelled) {
        setTotalCompMs(vLock.totalCompensationMs);
      }
    };
    checkRoute();
    const unsub = vLock.subscribe(() => {
      if (cancelled) return;
      setManualOffset(vLock.manualOffset);
      setTotalCompMs(vLock.totalCompensationMs);
    });
    const interval = setInterval(() => {
      if (cancelled) return;
      checkRoute();
      if (partyClient.isConnected) {
        setLiveStats({ lag: partyClient.lagMs, drift: partyClient.driftMs });
      }
      setDiag(partyClient.getSyncDiagnostics(engine));
    }, 600);
    return () => {
      cancelled = true;
      unsub();
      clearInterval(interval);
    };
  }, []);

  useEffect(() => {
    setIsDjDemocracy(partyClient.djDemocracy);
    return partyClient.subscribeDjDemocracy(setIsDjDemocracy);
  }, []);

  useEffect(() => {
    if (mode !== 'joining' || roomCode) return;
    return registerBackHandler(() => {
      stopCamera();
      setMode('menu');
      return true;
    }, 100);
  }, [mode, roomCode]);

  const handleOffsetChange = (val: number) => {
    const clamped = Math.max(-500, Math.min(500, Math.round(val)));
    setManualOffset(clamped);
    vLock.setManualOffset(clamped);
    setTotalCompMs(vLock.totalCompensationMs);
    hapticKeyTick();
  };

  const handleResetOffset = () => {
    setManualOffset(0);
    vLock.reset();
    setTotalCompMs(vLock.totalCompensationMs);
    hapticSelection();
  };

  const handleToggleDemocracy = () => {
    const next = !isDjDemocracy;
    setIsDjDemocracy(next);
    partyClient.toggleDjDemocracy(next);
    hapticMedium();
  };

  const renderVLockCard = () => {
    const offsetLabel =
      totalCompMs === 0
        ? '0ms · Aligned'
        : totalCompMs > 0
          ? `Total +${totalCompMs}ms · Ahead`
          : `Total ${totalCompMs}ms · Later`;

    const quickSteps = [-25, -10, -5, 5, 10, 25];

    return (
      <div className="bg-black/40 backdrop-blur-2xl rounded-2xl p-3.5 sm:p-4 border border-white/15 shadow-[0_8px_32px_rgba(0,0,0,0.5),inset_0_1px_1.5px_rgba(255,255,255,0.2)] space-y-3 min-w-0 overflow-hidden">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Sliders size={14} className="text-[#FA2D48] shrink-0" />
              <span className="text-white text-xs font-bold tracking-wider uppercase truncate">
                Device Latency
              </span>
            </div>
            <p className="text-[10px] text-white/50 mt-0.5 truncate">
              {vLock.deviceName} · Auto +{vLock.routeLatencyMs}ms {manualOffset !== 0 ? `· Fine ${manualOffset >= 0 ? `+${manualOffset}` : manualOffset}ms` : ''}
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {manualOffset !== 0 && (
              <button
                type="button"
                onClick={handleResetOffset}
                className="flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-white/[0.08] hover:bg-white/[0.14] text-white/85 border border-white/15 active:scale-95 transition-all"
              >
                <RotateCcw size={10} />
                Reset
              </button>
            )}
            <span
              className={cn(
                'text-[10px] font-mono font-semibold px-2.5 py-0.5 rounded-full border',
                totalCompMs === 0
                  ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                  : totalCompMs > 0
                    ? 'bg-[#FA2D48]/15 border-[#FA2D48]/35 text-rose-200'
                    : 'bg-sky-500/15 border-sky-400/35 text-sky-200'
              )}
            >
              {offsetLabel}
            </span>
          </div>
        </div>

        {/* Clean Bidirectional Slider (-500ms Play Later ← 0 → +500ms Play Ahead) */}
        <div className="space-y-1.5 pt-1">
          <div className="relative flex items-center">
            <div className="pointer-events-none absolute left-1/2 -translate-x-1/2 w-[1.5px] h-3.5 bg-white/40 rounded-full" />
            <input
              type="range"
              min={-500}
              max={500}
              step={5}
              value={manualOffset}
              onChange={(e) => handleOffsetChange(Number(e.target.value))}
              aria-label="Device Latency Offset"
              className="w-full accent-[#FA2D48] h-1.5 bg-white/15 rounded-lg appearance-none cursor-pointer relative z-10"
            />
          </div>
          <div className="flex justify-between text-[9.5px] text-white/45 font-mono">
            <span>-500ms · Play Later</span>
            <span className="text-white/60">0ms</span>
            <span>Play Ahead · +500ms</span>
          </div>
        </div>

        {/* Small Quick-Adjust Steps (-25, -10, -5, Reset, +5, +10, +25) */}
        <div className="grid grid-cols-7 gap-1 pt-0.5 min-w-0">
          {quickSteps.slice(0, 3).map((step) => (
            <button
              key={step}
              type="button"
              onClick={() => handleOffsetChange(manualOffset + step)}
              className="min-w-0 px-0.5 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.13] active:scale-90 text-[9.5px] sm:text-[10px] font-mono font-medium text-white/80 border border-white/10 transition-all truncate"
            >
              {step}ms
            </button>
          ))}
          <button
            type="button"
            onClick={handleResetOffset}
            className={cn(
              'min-w-0 px-0.5 py-1.5 rounded-lg text-[9.5px] sm:text-[10px] font-mono font-semibold border transition-all active:scale-90 truncate',
              manualOffset === 0
                ? 'bg-white/15 text-white border-white/25'
                : 'bg-white/[0.06] text-white/65 border-white/10 hover:text-white'
            )}
          >
            0ms
          </button>
          {quickSteps.slice(3).map((step) => (
            <button
              key={step}
              type="button"
              onClick={() => handleOffsetChange(manualOffset + step)}
              className="min-w-0 px-0.5 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.13] active:scale-90 text-[9.5px] sm:text-[10px] font-mono font-medium text-white/80 border border-white/10 transition-all truncate"
            >
              +{step}ms
            </button>
          ))}
        </div>

        {/* Collapsible Live Hardware & Clock Sync Diagnostics */}
        <div className="border-t border-white/10 pt-2.5">
          <button
            type="button"
            onClick={() => {
              hapticSelection();
              setShowDiagnostics((prev) => !prev);
            }}
            className="w-full flex items-center justify-between text-[11px] text-white/65 hover:text-white transition-colors"
          >
            <span className="flex items-center gap-1.5 font-medium">
              <Activity size={12} className="text-emerald-400" />
              Sync Diagnostics
            </span>
            <span className="flex items-center gap-2 font-mono text-[10px] text-white/50">
              <span>
                {diag.clock.minRttMs.toFixed(0)}ms RTT · {diag.clock.driftPpm >= 0 ? `+${diag.clock.driftPpm}` : diag.clock.driftPpm}ppm
              </span>
              <ChevronDown size={13} className={cn('transition-transform', showDiagnostics && 'rotate-180')} />
            </span>
          </button>

          {showDiagnostics && (
            <div className="mt-2.5 grid grid-cols-2 gap-1.5 text-[10px] font-mono">
              <div className="bg-white/[0.04] rounded-lg px-2.5 py-1.5 border border-white/[0.07]">
                <div className="text-white/40 text-[9px] uppercase">V-Clock Skew / Jitter</div>
                <div className="text-white/90 mt-0.5">
                  {diag.clock.driftPpm >= 0 ? `+${diag.clock.driftPpm}` : diag.clock.driftPpm}ppm · ±{diag.clock.jitterMs}ms
                </div>
              </div>
              <div className="bg-white/[0.04] rounded-lg px-2.5 py-1.5 border border-white/[0.07]">
                <div className="text-white/40 text-[9px] uppercase">Min RTT / Conf</div>
                <div className="text-white/90 mt-0.5">
                  {diag.clock.minRttMs}ms · {Math.round(diag.clock.confidence * 100)}%
                </div>
              </div>
              <div className="bg-white/[0.04] rounded-lg px-2.5 py-1.5 border border-white/[0.07]">
                <div className="text-white/40 text-[9px] uppercase">DSP Buffer / Trim</div>
                <div className="text-white/90 mt-0.5">
                  {diag.delayNodeMs}ms · {diag.dspTrimMs >= 0 ? `+${diag.dspTrimMs}` : diag.dspTrimMs}ms
                </div>
              </div>
              <div className="bg-white/[0.04] rounded-lg px-2.5 py-1.5 border border-white/[0.07]">
                <div className="text-white/40 text-[9px] uppercase">Audio HAL / Rate</div>
                <div className="text-white/90 mt-0.5">
                  {diag.halLatencyMs >= 0 ? `${diag.halLatencyMs}ms` : `${diag.dacLatencyMs}ms`} · {diag.activeRate.toFixed(4)}x
                </div>
              </div>
              <div className="col-span-2 bg-white/[0.03] rounded-lg px-2.5 py-1 border border-white/[0.06] flex items-center justify-between text-[9.5px] text-white/55">
                <span className="truncate">{diag.syncMode}</span>
                <span>Err: {diag.driftErrMs >= 0 ? `+${diag.driftErrMs}` : diag.driftErrMs}ms</span>
              </div>
            </div>
          )}
        </div>
      </div>
    );
  };

  const refreshIp = useCallback(async (ensureHostServer?: unknown) => {
    try {
      if (ensureHostServer === true || isHost) {
        await mediaNotificationService.startPartyServer().catch(() => {});
      }
      const details = await mediaNotificationService.getNetworkDetails();
      setNetworkDetails(details);
      if (details.ip && details.ip !== '127.0.0.1' && details.ip !== 'localhost') {
        setDetectedIp(details.ip);
      } else {
        setDetectedIp('');
      }
      setIsWifiOnline(details.isWifiOrHotspotActive);
    } catch (e) {
      console.warn('[VEENA] Failed to get device network details', e);
    }
  }, [isHost]);

  // Keep mode in sync with session state and ensure Host LAN IP is fresh
  useEffect(() => {
    if (roomCode) {
      if (isHost) {
        setMode('hosting');
        refreshIp(true);
      } else {
        setMode('guest_session');
      }
    } else {
      setMode('menu');
    }
  }, [roomCode, isHost, refreshIp]);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const scannerCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const qrFileInputRef = useRef<HTMLInputElement | null>(null);
  const animFrameRef = useRef<number | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const prewarmedStreamPromiseRef = useRef<Promise<MediaStream> | null>(null);
  const cameraSessionIdRef = useRef(0);
  const cameraStartingRef = useRef(false);
  const [qrPhotoError, setQrPhotoError] = useState<string | null>(null);
  const uiTimersRef = useRef<{ copyCode?: number; copyUrl?: number; shake?: number }>({});

  const lastScanTime = useRef(0);

  // Check network status (Wi-Fi or LAN) and listen for changes
  useEffect(() => {
    refreshIp(isHost);
    const checkNetwork = () => {
      refreshIp(isHost);
    };
    window.addEventListener('online', checkNetwork);
    window.addEventListener('offline', checkNetwork);
    window.addEventListener('focus', checkNetwork);
    document.addEventListener('visibilitychange', checkNetwork);
    return () => {
      window.removeEventListener('online', checkNetwork);
      window.removeEventListener('offline', checkNetwork);
      window.removeEventListener('focus', checkNetwork);
      document.removeEventListener('visibilitychange', checkNetwork);
      if (uiTimersRef.current.copyCode) clearTimeout(uiTimersRef.current.copyCode);
      if (uiTimersRef.current.copyUrl) clearTimeout(uiTimersRef.current.copyUrl);
      if (uiTimersRef.current.shake) clearTimeout(uiTimersRef.current.shake);
    };
  }, [refreshIp, isHost]);

  const requestBrowserCameraStream = useCallback(async (): Promise<MediaStream> => {
    const primary: MediaStreamConstraints = {
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
      audio: false,
    };
    try {
      return await navigator.mediaDevices.getUserMedia(primary);
    } catch (err: any) {
      if (err?.name === 'OverconstrainedError' || err?.name === 'NotFoundError' || err?.name === 'ConstraintNotSatisfiedError') {
        return await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      }
      throw err;
    }
  }, []);

  // Must be called synchronously inside user click handlers on Web so browsers treat getUserMedia as a user gesture.
  const prewarmWebCamera = useCallback(() => {
    if (Capacitor.isNativePlatform()) return;
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) return;
    if (streamRef.current?.active || prewarmedStreamPromiseRef.current) return;
    prewarmedStreamPromiseRef.current = requestBrowserCameraStream();
  }, [requestBrowserCameraStream]);

  // Stop camera stream on cleanup
  const stopCamera = useCallback((clearPrewarm = true) => {
    cameraSessionIdRef.current++;
    cameraStartingRef.current = false;
    if (clearPrewarm && prewarmedStreamPromiseRef.current) {
      const pending = prewarmedStreamPromiseRef.current;
      prewarmedStreamPromiseRef.current = null;
      pending.then((s) => s.getTracks().forEach((t) => t.stop())).catch(() => {});
    }
    if (animFrameRef.current) {
      cancelAnimationFrame(animFrameRef.current);
      animFrameRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setIsScanning(false);
  }, []);

  useEffect(() => {
    return () => {
      stopCamera();
    };
  }, [stopCamera]);

  const scanLoop = useCallback(() => {
    if (!streamRef.current) return;
    const video = videoRef.current;
    const canvas = scannerCanvasRef.current;
    if (!video || !canvas || video.readyState !== video.HAVE_ENOUGH_DATA) {
      animFrameRef.current = requestAnimationFrame(scanLoop);
      return;
    }

    const now = performance.now();
    // Throttle jsQR scanning to every 120ms (approx 8.3 FPS) to keep CPU low and prevent UI lockups
    if (now - lastScanTime.current > 120) {
      lastScanTime.current = now;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (ctx) {
        // Downscale to max 480px width for fast decoding without dropping frames
        const maxDim = 480;
        let width = video.videoWidth || 640;
        let height = video.videoHeight || 480;
        if (width > maxDim) {
          height = Math.round((height * maxDim) / width);
          width = maxDim;
        }
        canvas.width = width;
        canvas.height = height;
        ctx.drawImage(video, 0, 0, width, height);

        try {
          const imageData = ctx.getImageData(0, 0, width, height);
          const code = jsQR(imageData.data, imageData.width, imageData.height, {
            inversionAttempts: 'dontInvert',
          });

          if (code && code.data) {
            const partyInfo = extractPartyInfo(code.data);
            if (partyInfo) {
              hapticSuccess();
              stopCamera();
              onJoinRoom(partyInfo.code, partyInfo.hostIp);
              setMode('guest_session');
              return;
            }
          }
        } catch (_) {}
      }
    }

    animFrameRef.current = requestAnimationFrame(scanLoop);
  }, [onJoinRoom, stopCamera]);

  const handleQrImageSelected = useCallback(async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setQrPhotoError(null);

    const objectUrl = URL.createObjectURL(file);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const image = new Image();
        image.onload = () => resolve(image);
        image.onerror = () => reject(new Error('Could not read captured image'));
        image.src = objectUrl;
      });
      const canvas = scannerCanvasRef.current || document.createElement('canvas');
      const maxDim = 1024;
      let width = img.naturalWidth || img.width || 640;
      let height = img.naturalHeight || img.height || 640;
      if (width > maxDim || height > maxDim) {
        const scale = maxDim / Math.max(width, height);
        width = Math.max(1, Math.round(width * scale));
        height = Math.max(1, Math.round(height * scale));
      }
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) throw new Error('Canvas unavailable');
      ctx.drawImage(img, 0, 0, width, height);
      const imageData = ctx.getImageData(0, 0, width, height);
      const code = jsQR(imageData.data, imageData.width, imageData.height, {
        inversionAttempts: 'attemptBoth',
      });
      if (code?.data) {
        const partyInfo = extractPartyInfo(code.data);
        if (partyInfo) {
          hapticSuccess();
          stopCamera();
          onJoinRoom(partyInfo.code, partyInfo.hostIp);
          setMode('guest_session');
          return;
        }
      }
      hapticError();
      setQrPhotoError('No valid Veena Sync QR code found in that image. Try again or enter the 6-digit code.');
    } catch (_) {
      hapticError();
      setQrPhotoError('Could not scan that photo. Please try again or enter the 6-digit code.');
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  }, [onJoinRoom, stopCamera]);

  // Start Camera QR Scanner when joining in camera mode
  const startCamera = useCallback(async (promptIfDenied = true) => {
    if (streamRef.current?.active) return;
    stopCamera(false);
    const sessionId = ++cameraSessionIdRef.current;
    cameraStartingRef.current = true;
    setCameraError(null);
    setQrPhotoError(null);
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      cameraStartingRef.current = false;
      setCameraError(Capacitor.isNativePlatform()
        ? 'Camera stream unavailable on this device. Please enter the 6-digit code.'
        : 'https_required');
      return;
    }
    try {
      if (Capacitor.isNativePlatform()) {
        let granted = await mediaNotificationService.hasCameraPermission();
        if (sessionId !== cameraSessionIdRef.current) return;
        if (!granted && promptIfDenied) {
          granted = await mediaNotificationService.requestCameraPermission();
          if (sessionId !== cameraSessionIdRef.current) return;
        }
        if (!granted) {
          setCameraError('permission_denied');
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, 200));
        if (sessionId !== cameraSessionIdRef.current) return;
      }

      let stream: MediaStream | null = null;
      let lastErr: any = null;
      const prewarmed = prewarmedStreamPromiseRef.current;
      if (prewarmed) {
        prewarmedStreamPromiseRef.current = null;
        try {
          stream = await prewarmed;
        } catch (err: any) {
          lastErr = err;
        }
        if (sessionId !== cameraSessionIdRef.current) {
          if (stream) stream.getTracks().forEach((t) => t.stop());
          return;
        }
      }

      if (!stream) {
        const isNative = Capacitor.isNativePlatform();
        const isFirstFailureDenied = lastErr?.name === 'NotAllowedError' || lastErr?.name === 'PermissionDeniedError';
        if (!isFirstFailureDenied || isNative) {
          const delays = isNative ? [0, 200, 500] : [0, 250];
          for (const delay of delays) {
            if (delay > 0) {
              await new Promise((resolve) => setTimeout(resolve, delay));
              if (sessionId !== cameraSessionIdRef.current) return;
            }
            try {
              stream = await requestBrowserCameraStream();
              break;
            } catch (err: any) {
              lastErr = err;
              const isPermissionDenied = err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError';
              if (isPermissionDenied && !isNative) {
                break;
              }
              if (!isPermissionDenied && err?.name !== 'NotReadableError' && err?.name !== 'AbortError') {
                break;
              }
            }
          }
        }
      }

      if (!stream) throw lastErr || new Error('Failed to open camera stream');
      if (sessionId !== cameraSessionIdRef.current || !videoRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      streamRef.current = stream;
      videoRef.current.srcObject = stream;
      videoRef.current.setAttribute('playsinline', 'true');
      videoRef.current.setAttribute('autoplay', 'true');
      videoRef.current.muted = true;
      await videoRef.current.play();
      if (sessionId !== cameraSessionIdRef.current) {
        stopCamera();
        return;
      }
      setIsScanning(true);
      scanLoop();
    } catch (err: any) {
      if (sessionId !== cameraSessionIdRef.current) return;
      console.warn('[VEENA Camera Scan Error]', err);
      stopCamera();
      const isDenied = err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError';
      setCameraError(isDenied ? 'permission_denied' : 'Camera access unavailable. Please check permissions or enter the 6-digit code.');
    } finally {
      if (sessionId === cameraSessionIdRef.current) {
        cameraStartingRef.current = false;
      }
    }
  }, [stopCamera, scanLoop, requestBrowserCameraStream]);

  useEffect(() => {
    if (mode === 'joining' && joinTab === 'camera') {
      startCamera(true);
    } else {
      stopCamera();
    }
  }, [mode, joinTab, startCamera, stopCamera]);

  // Instant Camera Permission Recovery: when user grants Camera in OS dialog or returns from Settings,
  // auto-detect grant and restart scanner cleanly without forcing a tab switch.
  useEffect(() => {
    if (mode !== 'joining' || joinTab !== 'camera') return;
    let cancelled = false;
    let listenerSub: { remove: () => Promise<void> } | null = null;

    const retryIfPermitted = async () => {
      if (cancelled || streamRef.current || cameraStartingRef.current) return;
      try {
        if (Capacitor.isNativePlatform()) {
          const granted = await mediaNotificationService.hasCameraPermission();
          if (!granted || cancelled) return;
          startCamera(false);
          return;
        }
        if (typeof navigator !== 'undefined' && navigator.permissions?.query) {
          const status = await navigator.permissions.query({ name: 'camera' as PermissionName });
          if (status.state === 'granted' && !cancelled) {
            startCamera(false);
          }
        }
      } catch (_) {}
    };

    const onVisibility = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        retryIfPermitted();
      }
    };

    if (Capacitor.isNativePlatform()) {
      CapApp.addListener('appStateChange', ({ isActive }) => {
        if (isActive) retryIfPermitted();
      }).then((sub) => {
        if (cancelled) sub.remove().catch(() => {});
        else listenerSub = sub;
      }).catch(() => {});
    }

    window.addEventListener('focus', retryIfPermitted);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      cancelled = true;
      if (listenerSub) listenerSub.remove().catch(() => {});
      window.removeEventListener('focus', retryIfPermitted);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [mode, joinTab, startCamera]);

  const isLoopbackHost = (ip?: string) =>
    !ip || ip === '127.0.0.1' || ip === 'localhost' || ip === '::1';

  const cleanWifiIp = !isLoopbackHost(networkDetails.wifiIp) ? networkDetails.wifiIp : undefined;
  const cleanHotspotIp = !isLoopbackHost(networkDetails.hotspotIp) ? networkDetails.hotspotIp : undefined;
  const canSwitchNetwork = Boolean(isHost && cleanWifiIp && cleanHotspotIp && cleanWifiIp !== cleanHotspotIp);

  const selectedHostIp = canSwitchNetwork
    ? (preferredNetMode === 'hotspot' ? cleanHotspotIp : cleanWifiIp)
    : (cleanWifiIp || cleanHotspotIp || (!isLoopbackHost(detectedIp) ? detectedIp : ''));

  const activeNetworkLabel = canSwitchNetwork
    ? (preferredNetMode === 'hotspot' ? 'Hotspot' : 'Wi-Fi')
    : cleanWifiIp
      ? 'Wi-Fi'
      : (cleanHotspotIp || networkDetails.networkType === 'hotspot')
        ? 'Hotspot'
        : 'LAN';

  // Determine real LAN / Hotspot host IP address (never expose loopback 127.0.0.1 in Host QR/link)
  const activeHost = isHost
    ? (selectedHostIp || (!isLoopbackHost(hostIp) ? hostIp : ''))
    : (!isLoopbackHost(hostIp) ? hostIp : (selectedHostIp || ''));

  const joinUrl = activeHost
    ? `http://${activeHost}:8765/?party=${roomCode}&host=${activeHost}`
    : `/?party=${roomCode}`;
  const displayJoinUrl = activeHost
    ? `http://${activeHost}:8765/?party=${roomCode}`
    : 'Connect Wi-Fi or Hotspot for LAN link';

  const copyCode = async () => {
    try {
      await navigator.clipboard.writeText(roomCode);
      hapticSuccess();
      setCopiedCode(true);
      if (uiTimersRef.current.copyCode) clearTimeout(uiTimersRef.current.copyCode);
      uiTimersRef.current.copyCode = window.setTimeout(() => setCopiedCode(false), 2000);
    } catch {}
  };

  const copyJoinUrl = async () => {
    try {
      await navigator.clipboard.writeText(joinUrl);
      hapticSuccess();
      setCopiedUrl(true);
      if (uiTimersRef.current.copyUrl) clearTimeout(uiTimersRef.current.copyUrl);
      uiTimersRef.current.copyUrl = window.setTimeout(() => setCopiedUrl(false), 2000);
    } catch {}
  };

  const handleOpenWifi = () => {
    hapticSelection();
    mediaNotificationService.openWifiSettings();
  };

  const handleOpenHotspot = () => {
    hapticSelection();
    mediaNotificationService.openHotspotSettings();
  };

  const handleKeypadPress = (val: string) => {
    engine.unlockFromUserGesture();
    hapticKeyTick();
    if (joinError) setJoinError(null);
    if (val === 'back') {
      setJoinCode((prev) => prev.slice(0, -1));
    } else if (val === 'clear') {
      setJoinCode('');
    } else if (joinCode.length < 6) {
      const next = joinCode + val;
      setJoinCode(next);
      if (next.length === 6) {
        hapticKeyTick();
      }
    }
  };

  const triggerJoinError = (msg: string) => {
    hapticError();
    setIsVerifying(false);
    setJoinError(msg);
    setShakeError(true);
    if (uiTimersRef.current.shake) clearTimeout(uiTimersRef.current.shake);
    uiTimersRef.current.shake = window.setTimeout(() => setShakeError(false), 800);
  };

  const handleManualJoin = async (overrideCode?: string) => {
    const code = (overrideCode || joinCode).trim();
    if (code.length < 6 || isVerifying) return;
    setIsVerifying(true);
    setJoinError(null);
    hapticLight();

    try {
      let targetIp: string | undefined = manualHostIp.trim() || undefined;

      if (targetIp) {
        const res = await partyClient.checkHostRoom(targetIp, code);
        if (!res.found) {
          triggerJoinError(`No active party found at ${targetIp} with code #${code}.`);
          return;
        }
      } else {
        // Step 1: Probe via native UDP broadcast + subnet sweep
        const discovery = await mediaNotificationService.findPartyHost(code);
        if (discovery.found && discovery.hostIp) {
          targetIp = discovery.hostIp;
        } else {
          // Step 2: Try detected IP
          if (detectedIp && detectedIp !== '127.0.0.1' && detectedIp !== 'localhost') {
            const probe = await partyClient.checkHostRoom(detectedIp, code);
            if (probe.found) {
              targetIp = detectedIp;
            }
          }
        }
      }

      if (!targetIp) {
        triggerJoinError(`No host found with party code #${code}. Make sure you are on the same Wi-Fi or Host's Hotspot.`);
        return;
      }

      hapticSuccess();
      setIsVerifying(false);
      onJoinRoom(code, targetIp);
      setMode('guest_session');
    } catch (err: any) {
      triggerJoinError(err?.message || `Failed to connect to party #${code}`);
    }
  };

  const liveProgress = usePlaybackProgress();
  const effectiveProgress = liveProgress || progress;

  const renderTransportCard = (canControl: boolean) => {
    if (!currentTrack) {
      return (
        <div className="bg-black/40 backdrop-blur-xl rounded-2xl p-3.5 border border-white/15 flex items-center gap-3 text-white/45 text-xs">
          <div className="w-10 h-10 rounded-xl bg-white/[0.06] border border-white/10 flex items-center justify-center flex-shrink-0">
            <Music2 size={18} className="text-white/40" />
          </div>
          <span>Select a track to start synchronized playback</span>
        </div>
      );
    }

    const dur = currentTrack.duration || 0;
    const pct = Math.max(0, Math.min(100, (effectiveProgress || 0) * 100));

    return (
      <div className="bg-black/45 backdrop-blur-2xl rounded-2xl p-3.5 border border-white/15 shadow-[0_8px_32px_rgba(0,0,0,0.5),inset_0_1px_1.5px_rgba(255,255,255,0.2)] space-y-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="relative w-12 h-12 rounded-xl overflow-hidden bg-white/5 flex-shrink-0 border border-white/15">
            <CachedImage src={currentTrack.artworkUrl} alt={currentTrack.title} className="w-full h-full object-cover" />
            {isPlaying && (
              <div className="absolute inset-0 bg-black/40 backdrop-blur-[1px] flex items-center justify-center">
                <MusicalWaves isPlaying={isPlaying} size="sm" color="#FA2D48" />
              </div>
            )}
          </div>
          <div className="flex-1 min-w-0">
            <MarqueeText
              text={currentTrack.title}
              active
              className="text-white font-bold text-sm leading-tight"
            />
            <MarqueeText
              text={currentTrack.artist}
              active
              className="text-white/55 text-xs mt-0.5 leading-tight"
            />
          </div>
          {!canControl && (
            <span
              title="Host controls playback"
              className="flex items-center gap-1 px-2 py-1 rounded-full bg-white/[0.06] border border-white/10 text-[10px] font-semibold text-white/45 flex-shrink-0"
            >
              <Lock size={10} />
              <span>Locked</span>
            </span>
          )}
        </div>

        {/* Interactive Timeline Bar */}
        <div
          role="slider"
          aria-label="Party Playback Position"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(pct)}
          onClick={(e) => {
            if (!canControl || !onSeek) return;
            const rect = e.currentTarget.getBoundingClientRect();
            const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
            hapticSelection();
            onSeek(ratio);
          }}
          className={cn(
            'relative h-2 rounded-full bg-white/10 overflow-hidden',
            canControl ? 'cursor-pointer' : 'cursor-default opacity-80'
          )}
        >
          <div
            className="h-full bg-gradient-to-r from-[#FA2D48] to-[#FF5E74] rounded-full transition-[width] duration-150"
            style={{ width: `${pct}%` }}
          />
        </div>

        {/* Play / Pause / Prev / Next Controls */}
        <div className="flex items-center justify-between pt-0.5">
          <span className="text-[10px] font-mono text-white/40 w-10">
            {dur > 0 ? `${Math.floor(((effectiveProgress || 0) * dur) / 60)}:${String(Math.floor(((effectiveProgress || 0) * dur) % 60)).padStart(2, '0')}` : '0:00'}
          </span>

          <div className="flex items-center gap-3">
            <button
              type="button"
              disabled={!canControl}
              onClick={() => {
                if (!canControl) return;
                hapticLight();
                onPrevTrack?.();
              }}
              aria-label="Previous track"
              className={cn(
                'w-9 h-9 rounded-full flex items-center justify-center transition-all',
                canControl
                  ? 'bg-white/[0.08] hover:bg-white/[0.14] text-white active:scale-90 border border-white/10'
                  : 'bg-white/[0.03] text-white/25 cursor-not-allowed border border-white/5'
              )}
            >
              <SkipBack size={16} />
            </button>

            <button
              type="button"
              onClick={() => {
                hapticMedium();
                if (isPlaying) onPause?.();
                else onPlay?.();
              }}
              aria-label={isBuffering ? 'Loading track' : isPlaying ? 'Pause' : 'Play'}
              className="w-10 h-10 rounded-full flex items-center justify-center transition-all shadow-md bg-[#FA2D48] text-white hover:bg-[#ff3b56] active:scale-90 shadow-[0_4px_16px_rgba(250,45,72,0.45)]"
            >
              {isBuffering ? (
                <Loader2 size={18} className="animate-spin text-white" />
              ) : isPlaying ? (
                <Pause size={18} fill="currentColor" />
              ) : (
                <Play size={18} fill="currentColor" className="ml-0.5" />
              )}
            </button>

            <button
              type="button"
              disabled={!canControl}
              onClick={() => {
                if (!canControl) return;
                hapticLight();
                onNextTrack?.();
              }}
              aria-label="Next track"
              className={cn(
                'w-9 h-9 rounded-full flex items-center justify-center transition-all',
                canControl
                  ? 'bg-white/[0.08] hover:bg-white/[0.14] text-white active:scale-90 border border-white/10'
                  : 'bg-white/[0.03] text-white/25 cursor-not-allowed border border-white/5'
              )}
            >
              <SkipForward size={16} />
            </button>
          </div>

          <span className="text-[10px] font-mono text-white/40 w-10 text-right">
            {dur > 0 ? `${Math.floor(dur / 60)}:${String(Math.floor(dur % 60)).padStart(2, '0')}` : '0:00'}
          </span>
        </div>
      </div>
    );
  };

  // Desktop / Physical Keyboard input support for Party Room Code (0-9, Backspace, Delete, Enter)
  useEffect(() => {
    if (mode !== 'joining') return;

    const handlePartyKeyDown = (e: KeyboardEvent) => {
      // Don't intercept if user is typing in the manualHostIp text input
      const target = e.target as HTMLElement | null;
      if (target && target.tagName === 'INPUT' && (target as HTMLInputElement).type === 'text') {
        if (e.key === 'Enter') {
          handleManualJoin();
        }
        return;
      }

      if (e.key >= '0' && e.key <= '9') {
        e.preventDefault();
        handleKeypadPress(e.key);
      } else if (e.key === 'Backspace') {
        e.preventDefault();
        handleKeypadPress('back');
      } else if (e.key === 'Delete') {
        e.preventDefault();
        handleKeypadPress('clear');
      } else if (e.key === 'Enter') {
        e.preventDefault();
        if (joinCode.length === 6 && !isVerifying) {
          handleManualJoin();
        }
      }
    };

    window.addEventListener('keydown', handlePartyKeyDown);
    return () => window.removeEventListener('keydown', handlePartyKeyDown);
  }, [mode, joinCode, manualHostIp, detectedIp, isVerifying]);

  return (
    <div
      className="fixed inset-0 z-[200] flex items-end landscape:items-center sm:items-center justify-center p-0 landscape:p-3 sm:p-4 select-none veena-fade-in"
      role="dialog"
      aria-modal="true"
      aria-label="VEENA Party Mode"
    >
      <div className="absolute inset-0 bg-black/75" onClick={onClose} />

      <div
        onClick={(e) => e.stopPropagation()}
        className={cn(
          'relative z-10 w-full max-w-[min(96vw,28rem)] landscape:max-w-[min(95vw,52rem)] md:max-w-[min(94vw,48rem)] lg:max-w-[min(92vw,54rem)] max-h-[92vh] overflow-y-auto overflow-x-hidden rounded-t-3xl landscape:rounded-3xl sm:rounded-3xl',
          'veena-liquid-sheet veena-sheet-in',
          'flex flex-col p-4 sm:p-6 space-y-4'
        )}
      >
        <div className="absolute top-0 left-8 right-8 h-px bg-gradient-to-r from-transparent via-white/30 to-transparent pointer-events-none" />
        {/* Header */}
        <div className="flex items-center justify-between border-b border-white/[0.08] pb-4 flex-shrink-0">
          <div className="flex items-center gap-3">
            {mode !== 'menu' && !roomCode && (
              <button
                type="button"
                aria-label="Back"
                onClick={() => {
                  hapticSelection();
                  stopCamera();
                  setMode('menu');
                }}
                className="w-8 h-8 rounded-full bg-white/10 flex items-center justify-center text-white/70 hover:text-white transition-all active:scale-95"
              >
                <ArrowLeft size={16} />
              </button>
            )}
            <div
              className={cn(
                'w-9 h-9 rounded-2xl flex items-center justify-center transition-colors',
                connectionState === 'connected'
                  ? 'bg-emerald-500/15 border border-emerald-500/30 text-emerald-400'
                  : connectionState === 'connecting'
                  ? 'bg-amber-500/15 border border-amber-500/30 text-amber-400'
                  : 'bg-white/[0.08] border border-white/15 text-white/40'
              )}
            >
              <Radio size={18} className={connectionState === 'connecting' ? 'animate-pulse' : ''} />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-white font-extrabold text-base tracking-tight">
                  Veena Sync
                </h2>
                {connectionState === 'connected' && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-500/15 border border-emerald-500/30 text-emerald-400">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                    Live
                  </span>
                )}
                {connectionState === 'connecting' && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-500/15 border border-amber-500/30 text-amber-400">
                    <span className="w-1.5 h-1.5 rounded-full bg-amber-400 animate-pulse" />
                    Connecting…
                  </span>
                )}
              </div>
              <p className="text-white/50 text-xs">
                {mode === 'hosting' ? 'Host Session Active' : mode === 'guest_session' ? 'Connected to Session' : 'Synchronized local playback'}
              </p>
            </div>
          </div>
          <button
            onClick={() => {
              stopCamera();
              onClose();
            }}
            className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/15 flex items-center justify-center text-white/60 hover:text-white transition-colors"
            aria-label="Close"
          >
            <X size={16} />
          </button>
        </div>

        {/* 1. SELECTION MENU */}
        {mode === 'menu' && (
          <div className="grid grid-cols-1 landscape:grid-cols-2 md:grid-cols-2 gap-3.5 sm:gap-4">
            {/* Host Card */}
            <button
              onClick={() => {
                engine.unlockFromUserGesture();
                hapticMedium();
                refreshIp();
                onStartHost();
                setMode('hosting');
              }}
              className={cn(
                'w-full text-left p-5 rounded-2xl transition-all relative overflow-hidden group',
                'bg-gradient-to-br from-[#FA2D48]/25 via-black/40 to-black/40 backdrop-blur-2xl',
                'border border-[#FA2D48]/40 hover:border-[#FA2D48]/70 active:scale-[0.98]',
                'shadow-[0_8px_32px_rgba(250,45,72,0.25),inset_0_1px_1.5px_rgba(255,255,255,0.25)]'
              )}
            >
              <div className="absolute top-0 left-0 right-0 h-[1px] bg-gradient-to-r from-transparent via-white/30 to-transparent pointer-events-none" />
              <div className="flex items-start gap-4">
                <div className="w-12 h-12 rounded-2xl bg-[#FA2D48] text-white flex items-center justify-center shadow-[0_4px_16px_rgba(250,45,72,0.5)] flex-shrink-0 group-hover:scale-105 transition-transform">
                  <Wifi size={24} />
                </div>
                <div className="space-y-1">
                  <h3 className="text-white font-bold text-base">Host Session</h3>
                  <p className="text-white/60 text-xs leading-relaxed">
                    Broadcast your music synchronously across phones, tablets, and computers on your Wi-Fi or Hotspot.
                  </p>
                </div>
              </div>
            </button>

            {/* Guest Card */}
            <button
              onClick={() => {
                engine.unlockFromUserGesture();
                if (joinTab === 'camera') prewarmWebCamera();
                hapticSelection();
                refreshIp();
                setMode('joining');
              }}
              className={cn(
                'w-full text-left p-5 rounded-2xl transition-all relative overflow-hidden group',
                'bg-black/40 backdrop-blur-2xl border border-white/15 hover:border-white/30 active:scale-[0.98]',
                'shadow-[0_8px_32px_rgba(0,0,0,0.5),inset_0_1px_1.5px_rgba(255,255,255,0.2)]'
              )}
            >
              <div className="absolute top-0 left-0 right-0 h-[1px] bg-gradient-to-r from-transparent via-white/30 to-transparent pointer-events-none" />
              <div className="flex items-start gap-4">
                <div className="w-12 h-12 rounded-2xl bg-white/10 text-white flex items-center justify-center flex-shrink-0 group-hover:scale-105 transition-transform border border-white/10">
                  <Camera size={22} className="text-white/90" />
                </div>
                <div className="space-y-1">
                  <h3 className="text-white font-bold text-base">Join Session</h3>
                  <p className="text-white/60 text-xs leading-relaxed">
                    Scan the host's QR code or enter the 6-digit party code to synchronize audio playback.
                  </p>
                </div>
              </div>
            </button>
          </div>
        )}

        {/* 2. HOSTING VIEW */}
        {mode === 'hosting' && roomCode && (
          <div className="space-y-4">
            {!networkDetails.isWifiOrHotspotActive ? (
              <div className="bg-gradient-to-b from-amber-500/15 via-black/40 to-black/60 backdrop-blur-2xl rounded-3xl p-6 border border-amber-500/30 space-y-4 text-center shadow-[0_16px_40px_rgba(0,0,0,0.6)]">
                <div className="w-14 h-14 mx-auto rounded-2xl bg-amber-500/20 border border-amber-500/40 flex items-center justify-center text-amber-300 shadow-[0_0_24px_rgba(245,158,11,0.25)]">
                  <WifiOff size={28} />
                </div>
                <div className="space-y-1.5 max-w-[320px] mx-auto">
                  <h3 className="text-white font-bold text-base tracking-tight">Wi-Fi or Hotspot Required</h3>
                  <p className="text-white/60 text-xs leading-relaxed">
                    To broadcast audio to nearby listeners, connect to a local Wi-Fi network or turn on your Personal Hotspot.
                  </p>
                </div>
                <div className="flex flex-col gap-2 pt-2 max-w-[280px] mx-auto">
                  <button
                    onClick={handleOpenWifi}
                    className="w-full py-2.5 rounded-full bg-amber-500 text-black font-bold text-xs active:scale-95 transition-all shadow-md flex items-center justify-center gap-2"
                  >
                    <Wifi size={14} />
                    <span>Turn On Wi-Fi</span>
                  </button>
                  <button
                    onClick={handleOpenHotspot}
                    className="w-full py-2.5 rounded-full bg-white/10 hover:bg-white/15 border border-white/20 text-white font-semibold text-xs active:scale-95 transition-all flex items-center justify-center gap-2"
                  >
                    <Radio size={14} />
                    <span>Personal Hotspot</span>
                  </button>
                  <button
                    onClick={refreshIp}
                    className="w-full py-2 rounded-full text-white/50 hover:text-white text-[11px] font-medium flex items-center justify-center gap-1.5 active:scale-95 transition-all"
                  >
                    <RefreshCw size={12} />
                    <span>Check Network Again</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 landscape:grid-cols-2 md:grid-cols-2 gap-4 items-start min-w-0">
                {/* Left Column: Metrics, Room Code & QR */}
                <div className="space-y-4 min-w-0">
                  {/* Sync metrics bar */}
                <div className="grid grid-cols-3 gap-2">
                  <div className="bg-black/40 backdrop-blur-xl rounded-2xl p-2.5 text-center border border-white/15 shadow-[inset_0_1px_1px_rgba(255,255,255,0.2)]">
                    <p className="text-white text-sm font-black">{Math.round(liveStats.lag)}ms</p>
                    <p className="text-white/40 text-[9px] uppercase tracking-wider font-semibold">Latency</p>
                  </div>
                  <div className="bg-black/40 backdrop-blur-xl rounded-2xl p-2.5 text-center border border-white/15 shadow-[inset_0_1px_1px_rgba(255,255,255,0.2)]">
                    <p className="text-white text-sm font-black">{Math.round(liveStats.drift)}ms</p>
                    <p className="text-white/40 text-[9px] uppercase tracking-wider font-semibold">Offset</p>
                  </div>
                  <div className="bg-black/40 backdrop-blur-xl rounded-2xl p-2.5 text-center border border-white/15 shadow-[inset_0_1px_1px_rgba(255,255,255,0.2)]">
                    <p className="text-[#FA2D48] text-sm font-black">{peers.length}</p>
                    <p className="text-white/40 text-[9px] uppercase tracking-wider font-semibold">Listeners</p>
                  </div>
                </div>

                {/* Room code display */}
                <div className="bg-black/40 backdrop-blur-2xl rounded-2xl p-4 space-y-3 border border-white/15 text-center shadow-[0_8px_32px_rgba(0,0,0,0.5),inset_0_1px_1.5px_rgba(255,255,255,0.2)]">
                  <div className="flex items-center justify-between gap-2 px-1">
                    <p className="text-white/50 text-[10px] font-bold tracking-widest uppercase whitespace-nowrap shrink-0">
                      Veena Sync Code
                    </p>
                    {activeHost && (
                      <span className="text-[10px] font-mono px-2.5 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 whitespace-nowrap shrink-0">
                        {activeNetworkLabel}: {activeHost}
                      </span>
                    )}
                  </div>
                  {canSwitchNetwork && (
                    <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-white/[0.04] border border-white/[0.08]">
                      <button
                        type="button"
                        onClick={() => {
                          hapticSelection();
                          setPreferredNetMode('wifi');
                        }}
                        className={cn(
                          'min-h-[34px] px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-all active:scale-95 truncate',
                          preferredNetMode === 'wifi'
                            ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 shadow-sm'
                            : 'text-white/55 hover:text-white border border-transparent'
                        )}
                      >
                        Wi-Fi · {cleanWifiIp}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          hapticSelection();
                          setPreferredNetMode('hotspot');
                        }}
                        className={cn(
                          'min-h-[34px] px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-all active:scale-95 truncate',
                          preferredNetMode === 'hotspot'
                            ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 shadow-sm'
                            : 'text-white/55 hover:text-white border border-transparent'
                        )}
                      >
                        Hotspot · {cleanHotspotIp}
                      </button>
                    </div>
                  )}
                  <div className="flex items-center justify-center gap-1.5 sm:gap-2">
                    {roomCode.split('').map((digit, i) => (
                      <span
                        key={i}
                        className="w-8 h-10 sm:w-10 sm:h-12 flex items-center justify-center rounded-xl bg-white/[0.12] backdrop-blur-md text-white text-xl sm:text-2xl font-black border border-white/25 shadow-[inset_0_1px_2px_rgba(255,255,255,0.4),0_4px_12px_rgba(0,0,0,0.3)]"
                      >
                        {digit}
                      </span>
                    ))}
                  </div>
                  <button
                    onClick={copyCode}
                    className="w-full flex items-center justify-center gap-2 py-2.5 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-semibold text-white border border-white/10 transition-all active:scale-95"
                  >
                    {copiedCode ? <Check size={14} className="text-emerald-400" /> : <Copy size={14} />}
                    <span>{copiedCode ? 'Code Copied!' : 'Copy Code'}</span>
                  </button>
                </div>

                {/* Real QR Code Display */}
                <div className="flex flex-col items-center gap-3 bg-black/40 backdrop-blur-2xl p-4 rounded-2xl border border-white/15 shadow-[0_8px_32px_rgba(0,0,0,0.5),inset_0_1px_1.5px_rgba(255,255,255,0.2)]">
                  <RealQrCodeDisplay url={joinUrl} size={150} />
                  <div className="w-full text-center space-y-2">
                    <p className="text-white font-bold text-xs flex items-center justify-center gap-1.5">
                      <QrCode size={14} className="text-[#FA2D48]" />
                      <span>Scan to Join Instantly</span>
                    </p>
                    <div className="flex items-center justify-center gap-2 w-full min-w-0 px-1">
                      <span
                        title={joinUrl}
                        className="min-w-0 truncate px-3 py-1 rounded-lg bg-white/[0.05] border border-white/10 text-white/70 text-[11px] font-mono select-all"
                      >
                        {displayJoinUrl}
                      </span>
                      <button
                        onClick={refreshIp}
                        title="Refresh Local IP"
                        aria-label="Refresh Local IP"
                        className="flex-shrink-0 w-9 h-9 flex items-center justify-center rounded-full bg-white/10 text-white/60 hover:text-white transition-colors"
                      >
                        <RefreshCw size={13} />
                      </button>
                    </div>
                  </div>

                  <button
                    onClick={copyJoinUrl}
                    className="w-full flex items-center justify-center gap-2 py-2.5 rounded-xl bg-[#FA2D48]/15 hover:bg-[#FA2D48]/25 border border-[#FA2D48]/30 text-xs font-semibold text-[#FA2D48] transition-all active:scale-95 shadow-sm"
                  >
                    {copiedUrl ? <Check size={14} /> : <ExternalLink size={14} />}
                    <span>{copiedUrl ? 'Link Copied!' : 'Copy Join Link'}</span>
                  </button>
                </div>
                </div>

                {/* Right Column: Transport Controls, V-Lock, DJ Democracy, Participants & End */}
                <div className="space-y-4 min-w-0">

            {/* Live Synced Transport Controls */}
            {renderTransportCard(true)}

            {/* V-Lock Hardware Latency & Audio Route Card */}
            {renderVLockCard()}

            {/* Host Toggle: DJ Democracy */}
            <button
              type="button"
              role="switch"
              aria-checked={isDjDemocracy}
              aria-label="DJ Democracy"
              onClick={handleToggleDemocracy}
              className="veena-toggle w-full text-left bg-black/40 backdrop-blur-2xl rounded-2xl p-4 border border-white/15 shadow-[0_8px_32px_rgba(0,0,0,0.5),inset_0_1px_1.5px_rgba(255,255,255,0.2)] flex items-center justify-between cursor-pointer active:scale-[0.98] transition-all"
            >
              <div className="space-y-0.5 pr-2 min-w-0">
                <div className="flex items-center gap-2">
                  <ShieldCheck size={14} className={isDjDemocracy ? "text-emerald-400" : "text-amber-400"} />
                  <span className="text-white text-xs font-bold">DJ Democracy</span>
                  {isDjDemocracy && (
                    <span className="text-[9px] font-mono font-bold px-1.5 py-0.2 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                      ACTIVE
                    </span>
                  )}
                </div>
                <p className="text-white/40 text-[10px] leading-tight">
                  {isDjDemocracy
                    ? 'Guests can pause, play, and change tracks'
                    : 'Only host controls playback (Party Broadcaster)'}
                </p>
              </div>
              <div className="veena-toggle-thumb p-1 text-white flex-shrink-0" aria-hidden="true">
                {isDjDemocracy ? (
                  <ToggleRight size={32} className="text-[#FA2D48]" />
                ) : (
                  <ToggleLeft size={32} className="text-white/30" />
                )}
              </div>
            </button>

            {/* User Management / Participants List */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <p className="text-white/40 text-[10px] font-bold tracking-wider uppercase">
                  Participants ({peers.length + 1})
                </p>
                <div className="flex items-center gap-1.5 text-xs text-white/60">
                  <span>Host:</span>
                  <span className="font-semibold text-white">You</span>
                </div>
              </div>

              <div className="space-y-1.5 max-h-36 overflow-y-auto">
                {/* Host row */}
                <div className="flex items-center justify-between bg-black/40 backdrop-blur-md rounded-xl px-3 py-2 border border-amber-400/20 shadow-sm">
                  <div className="flex items-center gap-2">
                    <Crown size={14} className="text-amber-400" />
                    <span className="text-white text-xs font-bold">You (Host)</span>
                  </div>
                  <span className="text-emerald-400 text-[10px] font-semibold uppercase">Broadcasting</span>
                </div>

                {/* Peer rows */}
                {peers.map((peer) => (
                  <div
                    key={peer.id}
                    className="flex items-center justify-between bg-black/30 backdrop-blur-md rounded-xl px-3 py-2 border border-white/15 shadow-[inset_0_1px_1px_rgba(255,255,255,0.1)]"
                  >
                    <div className="flex items-center gap-2">
                      <div
                        className={cn(
                          'w-2 h-2 rounded-full',
                          peer.connected ? 'bg-emerald-400 animate-pulse' : 'bg-zinc-500'
                        )}
                      />
                      <span className="text-white text-xs font-medium">{peer.name}</span>
                    </div>
                    <span className="text-white/40 text-[11px] font-mono">{Math.round(peer.lagMs)}ms</span>
                  </div>
                ))}
              </div>
            </div>

            <button
              onClick={() => {
                hapticSelection();
                onStopParty();
                setMode('menu');
              }}
              className="w-full py-3 rounded-full text-xs font-bold text-[#FA2D48] hover:bg-[#FA2D48]/10 border border-[#FA2D48]/30 transition-all active:scale-95 flex items-center justify-center gap-2"
            >
              <LogOut size={14} />
              <span>End Session</span>
            </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* 3. GUEST SESSION DASHBOARD (When connected as listener) */}
        {mode === 'guest_session' && roomCode && (
          <div className="grid grid-cols-1 landscape:grid-cols-2 md:grid-cols-2 gap-4 items-start min-w-0">
            {/* Left Column: Status, Track & Nickname */}
            <div className="space-y-4 min-w-0">
              {/* Status & Room Badge */}
            <div className="bg-black/40 backdrop-blur-2xl rounded-2xl p-4 border border-white/15 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-pulse" />
                  <span className="text-white font-bold text-sm">Synced with Host</span>
                </div>
                <span className="px-2.5 py-1 rounded-full text-xs font-mono font-bold bg-[#FA2D48]/20 border border-[#FA2D48]/40 text-[#FA2D48]">
                  #{roomCode}
                </span>
              </div>

              {/* Sync metrics */}
              <div className="grid grid-cols-2 gap-2 pt-1">
                <div className="bg-white/[0.04] rounded-xl p-2.5 text-center border border-white/10">
                  <p className="text-white text-sm font-bold font-mono">{Math.round(liveStats.lag)}ms</p>
                  <p className="text-white/40 text-[10px] uppercase font-semibold">Latency</p>
                </div>
                <div className="bg-white/[0.04] rounded-xl p-2.5 text-center border border-white/10">
                  <p className="text-white text-sm font-bold font-mono">{Math.round(liveStats.drift)}ms</p>
                  <p className="text-white/40 text-[10px] uppercase font-semibold">Clock Offset</p>
                </div>
              </div>
            </div>

            {/* Currently Synced Track + Conditional Transport Controls */}
            {renderTransportCard(isDjDemocracy)}

            {/* User Management: Set Display Nickname */}
            <div className="bg-black/40 backdrop-blur-2xl rounded-2xl p-3.5 border border-white/15 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-white/50 text-xs font-semibold">Your Display Name</span>
                {!isEditingName && (
                  <button
                    onClick={() => {
                      setNameInput(userName);
                      setIsEditingName(true);
                    }}
                    className="flex items-center gap-1 text-xs text-[#FA2D48] hover:text-[#ff3b53] font-semibold"
                  >
                    <Edit3 size={12} />
                    <span>Edit</span>
                  </button>
                )}
              </div>

              {isEditingName ? (
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={nameInput}
                    onChange={(e) => setNameInput(e.target.value)}
                    placeholder="Enter nickname"
                    className="flex-1 bg-white/[0.08] rounded-xl px-3 py-1.5 text-xs text-white outline-none border border-white/20 focus:border-[#FA2D48]"
                    autoFocus
                  />
                  <button
                    onClick={handleSaveName}
                    className="px-3 py-1.5 rounded-xl bg-[#FA2D48] text-white text-xs font-bold"
                  >
                    Save
                  </button>
                </div>
              ) : (
                <div className="flex items-center gap-2 min-w-0">
                  <span className="text-white text-sm font-bold truncate">{userName}</span>
                  <span className="text-white/30 text-[11px] flex-shrink-0">(Visible to everyone in room)</span>
                </div>
              )}
            </div>
            </div>

            {/* Right Column: Participants, V-Lock & Leave */}
            <div className="space-y-4 min-w-0">
            {/* Connected Participants */}
            {peers.length > 0 && (
              <div className="space-y-1.5">
                <p className="text-white/40 text-[10px] font-bold tracking-wider uppercase">
                  Other Listeners in Room ({peers.length})
                </p>
                <div className="space-y-1 max-h-32 overflow-y-auto">
                  {peers.map((peer) => (
                    <div
                      key={peer.id}
                      className="flex items-center justify-between bg-black/30 backdrop-blur-md rounded-xl px-3 py-2 border border-white/15 shadow-sm"
                    >
                      <div className="flex items-center gap-2 min-w-0 flex-1 pr-2">
                        <span className="w-2 h-2 rounded-full bg-emerald-400 flex-shrink-0" />
                        <span className="text-white text-xs font-medium truncate">{peer.name}</span>
                      </div>
                      <span className="text-white/40 text-[11px] font-mono">{Math.round(peer.lagMs)}ms</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* V-Lock Hardware Latency & Audio Route Card */}
            {renderVLockCard()}

            {/* Leave Session Button */}
            <button
              onClick={() => {
                hapticSelection();
                onStopParty();
                setMode('menu');
              }}
              className="w-full py-3 rounded-full text-xs font-bold text-[#FA2D48] hover:bg-[#FA2D48]/10 border border-[#FA2D48]/30 transition-all active:scale-95 flex items-center justify-center gap-2"
            >
              <LogOut size={14} />
              <span>Leave Session</span>
            </button>
            </div>
          </div>
        )}

        {/* 4. GUEST JOINING VIEW (Camera QR Scanner + Numeric Keypad) */}
        {mode === 'joining' && (
          <div className="space-y-4">
            {/* Wi-Fi / Hotspot Warning banner */}
            {!networkDetails.isWifiOrHotspotActive && (
              <div className="p-3.5 rounded-2xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-between gap-3 shadow-sm">
                <div className="flex items-center gap-2.5 min-w-0">
                  <WifiOff size={16} className="text-amber-400 flex-shrink-0" />
                  <p className="text-white/80 text-xs leading-tight">
                    Join host Wi-Fi or Hotspot
                  </p>
                </div>
                <div className="flex items-center gap-1.5 flex-shrink-0">
                  <button
                    onClick={handleOpenWifi}
                    className="px-2.5 py-1 rounded-xl bg-amber-500 text-black text-[11px] font-bold active:scale-95 shadow-sm"
                  >
                    Wi-Fi
                  </button>
                  <button
                    onClick={handleOpenHotspot}
                    className="px-2.5 py-1 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-white/90 text-[11px] font-bold active:scale-95"
                  >
                    Hotspot
                  </button>
                </div>
              </div>
            )}

            {/* Display Name Row */}
            <div className="p-3 rounded-2xl bg-white/[0.04] border border-white/10 flex items-center justify-between gap-2.5">
              <span className="text-white/40 text-[11px] font-semibold shrink-0">Your Name:</span>
              <input
                type="text"
                value={userName}
                onChange={(e) => {
                  const val = e.target.value;
                  setUserName(val);
                  setNameInput(val);
                  try {
                    localStorage.setItem('veena_party_user_name', val);
                    localStorage.setItem('veena_profile_display_name', val.trim());
                    window.dispatchEvent(new CustomEvent('veena_profile_name_changed'));
                  } catch (_) {}
                  partyClient.updateName(val);
                }}
                placeholder="Enter your listener name"
                maxLength={24}
                className="bg-transparent text-xs text-white font-bold outline-none flex-1 placeholder:text-white/30 text-right"
              />
              <Edit3 size={13} className="text-[#FA2D48] shrink-0" />
            </div>

            {/* Tab switch between Live Camera & Numeric Keypad */}
            <div className="flex rounded-2xl bg-white/[0.04] p-1 border border-white/10">
              <button
                onClick={() => {
                  hapticLight();
                  prewarmWebCamera();
                  setJoinTab('camera');
                }}
                className={cn(
                  'flex-1 py-2 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 transition-all',
                  joinTab === 'camera'
                    ? 'bg-white text-black shadow-sm'
                    : 'text-white/60 hover:text-white'
                )}
              >
                <Camera size={14} />
                <span>Live Scanner</span>
              </button>
              <button
                onClick={() => {
                  hapticLight();
                  setJoinTab('keypad');
                }}
                className={cn(
                  'flex-1 py-2 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 transition-all',
                  joinTab === 'keypad'
                    ? 'bg-white text-black shadow-sm'
                    : 'text-white/60 hover:text-white'
                )}
              >
                <KeyRound size={14} />
                <span>Enter Code</span>
              </button>
            </div>

            {/* Camera QR Scanner View */}
            {joinTab === 'camera' && (
              <div className="space-y-3">
                <div className="relative w-full aspect-square max-h-[280px] rounded-2xl overflow-hidden bg-[#0A0A0E] border border-white/15 flex items-center justify-center">
                  <video
                    ref={videoRef}
                    autoPlay
                    playsInline
                    muted
                    poster="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"
                    className={cn(
                      'w-full h-full object-cover transition-opacity duration-300',
                      isScanning ? 'opacity-100' : 'opacity-0'
                    )}
                  />
                  <canvas ref={scannerCanvasRef} className="hidden" />
                  <input
                    ref={qrFileInputRef}
                    type="file"
                    accept="image/*"
                    capture="environment"
                    onChange={handleQrImageSelected}
                    className="hidden"
                  />

                  {/* Calm, Minimalist Loading State (No red laser scanline or crosshairs before video is ready) */}
                  {!isScanning && !cameraError && (
                    <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-[#0A0A0E] z-[5] pointer-events-none">
                      <div className="w-12 h-12 rounded-2xl bg-white/[0.05] border border-white/10 flex items-center justify-center text-white/60">
                        <Camera size={22} className="text-white/70 animate-pulse" />
                      </div>
                      <div className="text-center space-y-1">
                        <p className="text-xs font-semibold text-white/80">Starting Camera…</p>
                        <p className="text-[11px] text-white/40">Position host QR code in frame</p>
                      </div>
                    </div>
                  )}

                  {/* Animated laser scanline and reticle — ONLY visible once camera video is live */}
                  {isScanning && (
                    <div className="absolute inset-0 pointer-events-none flex flex-col justify-between p-6 z-[6]">
                      <div className="w-full flex justify-between">
                        <div className="w-8 h-8 border-t-2 border-l-2 border-[#FA2D48]" />
                        <div className="w-8 h-8 border-t-2 border-r-2 border-[#FA2D48]" />
                      </div>

                      <div className="relative w-full">
                        <div className="w-full h-0.5 bg-gradient-to-r from-transparent via-[#FA2D48] to-transparent shadow-[0_0_12px_#FA2D48] animate-pulse" />
                      </div>

                      <div className="w-full flex justify-between">
                        <div className="w-8 h-8 border-b-2 border-l-2 border-[#FA2D48]" />
                        <div className="w-8 h-8 border-b-2 border-r-2 border-[#FA2D48]" />
                      </div>
                    </div>
                  )}

                  {/* Camera Error / Permission Denied Card */}
                  {cameraError && (
                    <div className="absolute inset-0 bg-[#0A0A0E] p-6 flex flex-col items-center justify-center text-center space-y-3 z-[8]">
                      <div className="w-12 h-12 rounded-2xl bg-white/[0.05] border border-white/10 flex items-center justify-center text-white/50">
                        {cameraError === 'https_required' ? (
                          <Camera size={22} className="text-white/75" />
                        ) : (
                          <CameraOff size={22} className="text-white/60" />
                        )}
                      </div>
                      <div className="space-y-1 max-w-[260px]">
                        <p className="text-sm font-semibold text-white">
                          {cameraError === 'https_required'
                            ? 'Scan Host QR Code'
                            : !Capacitor.isNativePlatform() && cameraError === 'permission_denied'
                              ? 'Camera Access Blocked'
                              : 'Camera Access Required'}
                        </p>
                        <p className="text-xs text-white/50 leading-relaxed">
                          {qrPhotoError
                            ? qrPhotoError
                            : cameraError === 'https_required'
                              ? 'Live video preview requires HTTPS in browsers. Tap Open Camera to scan a photo of the QR code, or enter the 6-digit code.'
                              : cameraError === 'permission_denied'
                                ? Capacitor.isNativePlatform()
                                  ? 'Camera permission was denied. Allow camera access in Settings to scan Party QR codes.'
                                  : 'Allow camera access in your browser bar and tap Try Again, or scan a photo of the QR code.'
                                : cameraError}
                        </p>
                      </div>
                      <div className="flex flex-col w-full max-w-[200px] gap-2 pt-1">
                        {cameraError === 'https_required' ? (
                          <button
                            onClick={() => {
                              hapticLight();
                              setQrPhotoError(null);
                              qrFileInputRef.current?.click();
                            }}
                            className="w-full py-2.5 rounded-full bg-white text-black font-semibold text-xs active:scale-95 transition-all shadow-md"
                          >
                            Open Camera
                          </button>
                        ) : (
                          <button
                            onClick={() => {
                              hapticLight();
                              prewarmWebCamera();
                              startCamera(true);
                            }}
                            className="w-full py-2.5 rounded-full bg-white text-black font-semibold text-xs active:scale-95 transition-all shadow-md"
                          >
                            Try Again
                          </button>
                        )}
                        {Capacitor.isNativePlatform() ? (
                          <button
                            onClick={() => {
                              hapticLight();
                              mediaNotificationService.openAppSettings();
                            }}
                            className="w-full py-2 rounded-full bg-white/[0.12] hover:bg-white/[0.18] border border-white/20 text-white font-semibold text-xs active:scale-95 transition-all"
                          >
                            Open Settings
                          </button>
                        ) : (
                          cameraError !== 'https_required' && (
                            <button
                              onClick={() => {
                                hapticLight();
                                setQrPhotoError(null);
                                qrFileInputRef.current?.click();
                              }}
                              className="w-full py-2 rounded-full bg-white/[0.12] hover:bg-white/[0.18] border border-white/20 text-white font-semibold text-xs active:scale-95 transition-all"
                            >
                              Scan QR Photo
                            </button>
                          )
                        )}
                        <button
                          onClick={() => {
                            hapticKeyTick();
                            setJoinTab('keypad');
                          }}
                          className="w-full py-2 rounded-full bg-white/[0.06] hover:bg-white/[0.1] border border-white/10 text-white/75 font-medium text-xs active:scale-95 transition-all"
                        >
                          Enter Code Instead
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                <p className="text-center text-white/40 text-xs">
                  Point camera at the Host's Party QR code to connect automatically.
                </p>
              </div>
            )}

            {/* Numeric Keypad View */}
            {joinTab === 'keypad' && (
              <div className="space-y-4">
                {/* Code display boxes: Frosted Glass Cells with Shake on Error */}
                <div
                  className={cn(
                    'flex items-center justify-center gap-2 transition-transform duration-200',
                    shakeError && 'animate-shake'
                  )}
                >
                  {[0, 1, 2, 3, 4, 5].map((i) => {
                    const isFilled = !!joinCode[i];
                    const isCurrent = joinCode.length === i;
                    return (
                      <span
                        key={i}
                        className={cn(
                          'w-10 h-12 sm:w-11 sm:h-14 flex items-center justify-center rounded-xl text-xl sm:text-2xl font-semibold select-none transition-all duration-150',
                          shakeError
                            ? 'bg-red-500/15 border-2 border-red-500 text-red-200 shadow-[0_0_15px_rgba(239,68,68,0.3)]'
                            : isFilled
                            ? 'bg-white/[0.12] border border-white/40 text-white shadow-[0_2px_10px_rgba(0,0,0,0.5),inset_0_1px_1px_rgba(255,255,255,0.2)]'
                            : isCurrent
                            ? 'bg-white/[0.06] border border-white/40 ring-1 ring-white/30 text-white/30'
                            : 'bg-white/[0.04] border border-white/10 text-white/20'
                        )}
                      >
                        {joinCode[i] || '—'}
                      </span>
                    );
                  })}
                </div>

                {/* Real connection error message if join fails */}
                {joinError && (
                  <div className="p-3 rounded-2xl bg-red-500/10 border border-red-500/25 flex items-start gap-2.5 veena-fade-in">
                    <AlertCircle size={16} className="text-red-400 flex-shrink-0 mt-0.5" />
                    <p className="text-red-200 text-xs leading-relaxed font-medium">
                      {joinError}
                    </p>
                  </div>
                )}

                {/* Host IP Field for seamless LAN connection without scanning */}
                <div className="flex items-center gap-2 bg-white/[0.05] rounded-xl px-3 py-2 border border-white/10">
                  <span className="text-white/40 text-[11px] font-medium whitespace-nowrap">Host IP:</span>
                  <input
                    type="text"
                    value={manualHostIp}
                    onChange={(e) => {
                      setManualHostIp(e.target.value);
                      if (joinError) setJoinError(null);
                    }}
                    placeholder={detectedIp || 'Auto-discover on LAN'}
                    className="bg-transparent text-white font-mono text-xs w-full outline-none placeholder:text-white/25"
                  />
                </div>

                {/* 3x4 Onscreen Numeric Keypad */}
                <div className="grid grid-cols-3 gap-2">
                  {['1', '2', '3', '4', '5', '6', '7', '8', '9', 'C', '0', '⌫'].map((k) => (
                    <button
                      key={k}
                      onClick={() => {
                        if (k === '⌫') handleKeypadPress('back');
                        else if (k === 'C') handleKeypadPress('clear');
                        else handleKeypadPress(k);
                      }}
                      className={cn(
                        'h-12 rounded-xl text-lg font-medium transition-transform duration-75 flex items-center justify-center active:scale-95 select-none',
                        k === 'C' || k === '⌫'
                          ? 'bg-white/[0.04] text-white/50 hover:bg-white/[0.08] border border-white/10'
                          : 'bg-white/[0.07] hover:bg-white/[0.12] text-white border border-white/15 shadow-[0_2px_8px_rgba(0,0,0,0.3)]'
                      )}
                    >
                      {k}
                    </button>
                  ))}
                </div>

                <button
                  disabled={joinCode.length < 6 || isVerifying}
                  onClick={() => {
                    engine.unlockFromUserGesture();
                    handleManualJoin();
                  }}
                  className={cn(
                    'w-full py-3.5 rounded-full font-bold text-xs uppercase tracking-wider transition-all shadow-md flex items-center justify-center gap-2',
                    joinCode.length === 6 && !isVerifying
                      ? 'bg-white text-black active:scale-95 shadow-[0_4px_20px_rgba(255,255,255,0.25)]'
                      : 'bg-white/10 text-white/30 cursor-not-allowed'
                  )}
                >
                  {isVerifying ? (
                    <>
                      <RefreshCw size={14} className="animate-spin text-black" />
                      <span>Verifying Connection…</span>
                    </>
                  ) : (
                    <span>Connect & Synchronize</span>
                  )}
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
