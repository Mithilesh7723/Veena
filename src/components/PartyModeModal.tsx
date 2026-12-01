import React, { useState, useEffect, useRef, useCallback } from 'react';
import QRCode from 'qrcode';
import jsQR from 'jsqr';
import {
  X, Radio, Wifi, WifiOff, Users, Copy, Check, ExternalLink, QrCode,
  Camera, CameraOff, AlertTriangle, AlertCircle, ArrowLeft, KeyRound, Sparkles,
  RefreshCw, Crown, Edit3, Volume2, Music2, LogOut, Disc,
  Sliders, Headphones, Speaker, Bluetooth, ShieldCheck, ToggleLeft, ToggleRight
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { Capacitor } from '@capacitor/core';
import type { PartyPeer, Track } from '@/types/music';
import { hapticMedium, hapticSuccess, hapticError, hapticSelection, hapticImpact, hapticLight, hapticKeyTick } from '@/services/haptics';
import { mediaNotificationService } from '@/services/mediaNotification';
import { partyClient } from '@/services/partySync';
import { vLock, type AudioRouteType } from '@/services/vLock';
import CachedImage from '@/components/ui/CachedImage';
import MusicalWaves from '@/components/ui/MusicalWaves';

interface PartyModeModalProps {
  isHost: boolean;
  roomCode: string;
  peers: PartyPeer[];
  hostIp?: string;
  connectionState?: string;
  currentTrack?: Track | null;
  isPlaying?: boolean;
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
    networkType: 'wifi' | 'hotspot' | 'cellular' | 'none';
    isWifiOrHotspotActive: boolean;
  }>({
    ip: '',
    networkType: 'none',
    isWifiOrHotspotActive: false,
  });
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
  const [isDjDemocracy, setIsDjDemocracy] = useState<boolean>(() => partyClient.djDemocracy);

  useEffect(() => {
    const checkRoute = async () => {
      try {
        const res = await mediaNotificationService.getAudioOutputRoute();
        if (res && res.route) {
          setAudioRoute(res.route as AudioRouteType);
          vLock.setRoute(res.route as AudioRouteType);
        }
      } catch (_) {}
    };
    checkRoute();
    const interval = setInterval(checkRoute, 2500);
    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    setIsDjDemocracy(partyClient.djDemocracy);
  }, [partyClient.djDemocracy]);

  const handleOffsetChange = (val: number) => {
    setManualOffset(val);
    vLock.setManualOffset(val);
    hapticKeyTick();
  };

  const handleResetOffset = () => {
    setManualOffset(0);
    vLock.setManualOffset(0);
    hapticSelection();
  };

  const handleToggleDemocracy = () => {
    const next = !isDjDemocracy;
    setIsDjDemocracy(next);
    partyClient.toggleDjDemocracy(next);
    hapticMedium();
  };

  const renderVLockCard = () => (
    <div className="bg-black/40 backdrop-blur-2xl rounded-2xl p-4 border border-white/15 shadow-[0_8px_32px_rgba(0,0,0,0.5),inset_0_1px_1.5px_rgba(255,255,255,0.2)] space-y-3">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Sliders size={14} className="text-[#FA2D48]" />
          <span className="text-white text-xs font-bold tracking-wider uppercase">V-Lock Hardware Calibration</span>
        </div>
        <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-300">
          {vLock.totalCompensationMs >= 0 ? `+${vLock.totalCompensationMs}ms` : `${vLock.totalCompensationMs}ms`}
        </span>
      </div>

      {/* Detected Route Badge */}
      <div className="flex items-center justify-between bg-white/[0.04] rounded-xl px-3 py-2.5 border border-white/10">
        <div className="flex items-center gap-2.5">
          {audioRoute.includes('bluetooth') ? (
            <Bluetooth size={16} className="text-cyan-400 flex-shrink-0" />
          ) : audioRoute === 'wired' || audioRoute === 'usb_dac' ? (
            <Headphones size={16} className="text-amber-400 flex-shrink-0" />
          ) : (
            <Speaker size={16} className="text-emerald-400 flex-shrink-0" />
          )}
          <div>
            <p className="text-white text-xs font-semibold leading-tight">{vLock.currentRoute.label}</p>
            <p className="text-white/40 text-[10px]">Profile: {vLock.currentRoute.defaultLatencyMs}ms physical buffer</p>
          </div>
        </div>
        <span className="text-[9px] font-mono font-medium text-white/70 bg-black/40 px-2 py-0.5 rounded-md border border-white/10">
          Auto Lock
        </span>
      </div>

      {/* Manual Micro-Offset Slider & Quick Nudges */}
      <div className="space-y-2 pt-0.5">
        <div className="flex items-center justify-between text-xs">
          <span className="text-white/50 text-[11px] font-medium">Acoustic Phase Fine-Tune</span>
          <div className="flex items-center gap-2">
            <span className="text-white font-mono font-bold text-xs bg-white/10 px-2 py-0.5 rounded-md border border-white/10">
              {manualOffset >= 0 ? `+${manualOffset}ms` : `${manualOffset}ms`}
            </span>
            {manualOffset !== 0 && (
              <button
                onClick={handleResetOffset}
                className="text-[10px] text-[#FA2D48] hover:underline font-semibold"
              >
                Reset
              </button>
            )}
          </div>
        </div>
        <input
          type="range"
          min={-200}
          max={200}
          step={5}
          value={manualOffset}
          onChange={(e) => handleOffsetChange(Number(e.target.value))}
          className="w-full accent-[#FA2D48] h-1.5 bg-white/15 rounded-lg appearance-none cursor-pointer"
        />
        <div className="flex justify-between text-[9px] text-white/30 font-mono">
          <span>-200ms Lead</span>
          <span>0ms (Balanced)</span>
          <span>+200ms Lag</span>
        </div>

        {/* Quick Micro-Nudge Buttons */}
        <div className="grid grid-cols-5 gap-1.5 pt-1">
          <button
            onClick={() => handleOffsetChange(Math.max(-200, manualOffset - 25))}
            className="py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] active:scale-90 text-[10px] font-mono text-white/70 border border-white/10 transition-transform"
          >
            -25ms
          </button>
          <button
            onClick={() => handleOffsetChange(Math.max(-200, manualOffset - 5))}
            className="py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] active:scale-90 text-[10px] font-mono text-white/70 border border-white/10 transition-transform"
          >
            -5ms
          </button>
          <button
            onClick={handleResetOffset}
            className={cn(
              "py-1 rounded-lg text-[10px] font-mono border transition-transform active:scale-90",
              manualOffset === 0
                ? "bg-white/15 text-white font-bold border-white/20"
                : "bg-white/[0.06] text-white/50 border-white/10 hover:text-white"
            )}
          >
            0ms
          </button>
          <button
            onClick={() => handleOffsetChange(Math.min(200, manualOffset + 5))}
            className="py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] active:scale-90 text-[10px] font-mono text-white/70 border border-white/10 transition-transform"
          >
            +5ms
          </button>
          <button
            onClick={() => handleOffsetChange(Math.min(200, manualOffset + 25))}
            className="py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] active:scale-90 text-[10px] font-mono text-white/70 border border-white/10 transition-transform"
          >
            +25ms
          </button>
        </div>
      </div>
    </div>
  );

  const refreshIp = useCallback(async () => {
    try {
      await mediaNotificationService.startPartyServer().catch(() => {});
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
  }, []);

  useEffect(() => {
    refreshIp();
  }, [refreshIp]);

  // Keep mode in sync with session state
  useEffect(() => {
    if (roomCode) {
      if (isHost) {
        setMode('hosting');
      } else {
        setMode('guest_session');
      }
    } else {
      setMode('menu');
    }
  }, [roomCode, isHost]);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const scannerCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const animFrameRef = useRef<number | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const lastScanTime = useRef(0);

  // Check network status (Wi-Fi or LAN) and listen for changes
  useEffect(() => {
    refreshIp();
    const checkNetwork = () => {
      refreshIp();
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
    };
  }, [refreshIp]);

  // Stop camera stream on cleanup
  const stopCamera = useCallback(() => {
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

  // Start Camera QR Scanner when joining in camera mode
  const startCamera = useCallback(async () => {
    stopCamera();
    setCameraError(null);
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setCameraError('Live video stream is restricted by browser security. Please enter the 6-digit code.');
      return;
    }
    try {
      if (Capacitor.isNativePlatform()) {
        const granted = await mediaNotificationService.requestCameraPermission();
        if (!granted) {
          setCameraError('permission_denied');
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, 300));
      }
      const constraints: MediaStreamConstraints = {
        video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      };
      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        videoRef.current.setAttribute('playsinline', 'true');
        videoRef.current.setAttribute('autoplay', 'true');
        videoRef.current.muted = true;
        await videoRef.current.play();
        setIsScanning(true);
        scanLoop();
      }
    } catch (err: any) {
      console.warn('[VEENA Camera Scan Error]', err);
      stopCamera();
      const isDenied = err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError';
      setCameraError(isDenied ? 'permission_denied' : 'Camera access unavailable. Please check permissions or enter the 6-digit code.');
    }
  }, [stopCamera, scanLoop]);

  useEffect(() => {
    if (mode === 'joining' && joinTab === 'camera') {
      startCamera();
    } else {
      stopCamera();
    }
  }, [mode, joinTab, startCamera, stopCamera]);

  // Determine LAN / accessible host IP address
  const activeHost = hostIp || detectedIp || '';

  const joinUrl = activeHost
    ? `http://${activeHost}:8765/?party=${roomCode}&host=${activeHost}`
    : `/?party=${roomCode}`;

  const copyCode = async () => {
    try {
      await navigator.clipboard.writeText(roomCode);
      hapticSuccess();
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 2000);
    } catch {}
  };

  const copyJoinUrl = async () => {
    try {
      await navigator.clipboard.writeText(joinUrl);
      hapticSuccess();
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 2000);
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
    setTimeout(() => setShakeError(false), 800);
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
      className="fixed inset-0 z-[200] flex items-end landscape:items-center sm:items-center justify-center p-0 landscape:p-3 sm:p-4 select-none animate-in fade-in duration-200"
      role="dialog"
      aria-modal="true"
      aria-label="VEENA Party Mode"
    >
      <div className="absolute inset-0 bg-black/80 backdrop-blur-md" onClick={onClose} />

      <div
        onClick={(e) => e.stopPropagation()}
        className={cn(
          'relative z-10 w-full max-w-md landscape:max-w-4xl md:max-w-3xl max-h-[92vh] overflow-y-auto rounded-t-3xl landscape:rounded-3xl sm:rounded-3xl',
          'bg-[#0C0C10]/95 backdrop-blur-3xl border border-white/20 shadow-[0_24px_80px_rgba(0,0,0,0.95),inset_0_1px_1.5px_rgba(255,255,255,0.3)]',
          'flex flex-col p-4 sm:p-6 space-y-4'
        )}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-white/[0.08] pb-4 flex-shrink-0">
          <div className="flex items-center gap-3">
            {mode !== 'menu' && !roomCode && (
              <button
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
              <div className="grid grid-cols-1 landscape:grid-cols-2 md:grid-cols-2 gap-4 items-start">
                {/* Left Column: Metrics, Room Code & QR */}
                <div className="space-y-4">
                  {/* Sync metrics bar */}
                <div className="grid grid-cols-3 gap-2">
                  <div className="bg-black/40 backdrop-blur-xl rounded-2xl p-2.5 text-center border border-white/15 shadow-[inset_0_1px_1px_rgba(255,255,255,0.2)]">
                    <p className="text-white text-sm font-black">{Math.round(lagMs)}ms</p>
                    <p className="text-white/40 text-[9px] uppercase tracking-wider font-semibold">Latency</p>
                  </div>
                  <div className="bg-black/40 backdrop-blur-xl rounded-2xl p-2.5 text-center border border-white/15 shadow-[inset_0_1px_1px_rgba(255,255,255,0.2)]">
                    <p className="text-white text-sm font-black">{Math.round(driftMs)}ms</p>
                    <p className="text-white/40 text-[9px] uppercase tracking-wider font-semibold">Offset</p>
                  </div>
                  <div className="bg-black/40 backdrop-blur-xl rounded-2xl p-2.5 text-center border border-white/15 shadow-[inset_0_1px_1px_rgba(255,255,255,0.2)]">
                    <p className="text-[#FA2D48] text-sm font-black">{peers.length}</p>
                    <p className="text-white/40 text-[9px] uppercase tracking-wider font-semibold">Listeners</p>
                  </div>
                </div>

                {/* Room code display */}
                <div className="bg-black/40 backdrop-blur-2xl rounded-2xl p-4 space-y-3 border border-white/15 text-center shadow-[0_8px_32px_rgba(0,0,0,0.5),inset_0_1px_1.5px_rgba(255,255,255,0.2)]">
                  <div className="flex items-center justify-between px-1">
                    <p className="text-white/50 text-[10px] font-bold tracking-widest uppercase">
                      Veena Sync Code
                    </p>
                    {activeHost && (
                      <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-300">
                        {networkDetails.networkType === 'hotspot' ? 'Hotspot' : 'LAN'}: {activeHost}
                      </span>
                    )}
                  </div>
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
                  <div className="text-center space-y-1">
                    <p className="text-white font-bold text-xs flex items-center justify-center gap-1.5">
                      <QrCode size={14} className="text-[#FA2D48]" />
                      <span>Scan to Join Instantly</span>
                    </p>
                    <div className="flex items-center justify-center gap-1.5 px-2">
                      <p className="text-white/50 text-[11px] font-mono break-all">
                        {joinUrl}
                      </p>
                      <button
                        onClick={refreshIp}
                        title="Refresh Local IP"
                        className="p-1 rounded-full bg-white/10 text-white/50 hover:text-white transition-colors"
                      >
                        <RefreshCw size={11} />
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

                {/* Right Column: V-Lock, DJ Democracy, Participants & End */}
                <div className="space-y-4">

            {/* V-Lock Hardware Latency & Audio Route Card */}
            {renderVLockCard()}

            {/* Host Toggle: DJ Democracy */}
            <div
              onClick={handleToggleDemocracy}
              className="bg-black/40 backdrop-blur-2xl rounded-2xl p-4 border border-white/15 shadow-[0_8px_32px_rgba(0,0,0,0.5),inset_0_1px_1.5px_rgba(255,255,255,0.2)] flex items-center justify-between cursor-pointer active:scale-[0.98] transition-all"
            >
              <div className="space-y-0.5 pr-2">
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
              <div className="p-1 text-white flex-shrink-0">
                {isDjDemocracy ? (
                  <ToggleRight size={32} className="text-[#FA2D48]" />
                ) : (
                  <ToggleLeft size={32} className="text-white/30" />
                )}
              </div>
            </div>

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
          <div className="grid grid-cols-1 landscape:grid-cols-2 md:grid-cols-2 gap-4 items-start">
            {/* Left Column: Status, Track & Nickname */}
            <div className="space-y-4">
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
                  <p className="text-white text-sm font-bold font-mono">{Math.round(lagMs)}ms</p>
                  <p className="text-white/40 text-[10px] uppercase font-semibold">Latency</p>
                </div>
                <div className="bg-white/[0.04] rounded-xl p-2.5 text-center border border-white/10">
                  <p className="text-white text-sm font-bold font-mono">{Math.round(driftMs)}ms</p>
                  <p className="text-white/40 text-[10px] uppercase font-semibold">Clock Offset</p>
                </div>
              </div>
            </div>

            {/* Currently Synced Track */}
            {currentTrack && (
              <div className="bg-black/40 backdrop-blur-2xl rounded-2xl p-3.5 border border-white/15 flex items-center gap-3.5">
                <div className="relative w-12 h-12 rounded-xl overflow-hidden bg-white/5 flex-shrink-0 border border-white/10">
                  <CachedImage src={currentTrack.artworkUrl} alt={currentTrack.title} className="w-full h-full object-cover" />
                  {isPlaying && (
                    <div className="absolute inset-0 bg-black/40 backdrop-blur-[1px] flex items-center justify-center">
                      <MusicalWaves isPlaying={isPlaying} size="sm" color="#FA2D48" />
                    </div>
                  )}
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-white font-bold text-sm truncate">{currentTrack.title}</p>
                  <p className="text-white/50 text-xs truncate mt-0.5">{currentTrack.artist}</p>
                </div>
              </div>
            )}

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
                <div className="flex items-center gap-2">
                  <span className="text-white text-sm font-bold">{userName}</span>
                  <span className="text-white/30 text-[11px]">(Visible to everyone in room)</span>
                </div>
              )}
            </div>
            </div>

            {/* Right Column: Participants, V-Lock & Leave */}
            <div className="space-y-4">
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
                      <div className="flex items-center gap-2">
                        <span className="w-2 h-2 rounded-full bg-emerald-400" />
                        <span className="text-white text-xs font-medium">{peer.name}</span>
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
                    Connect to the host's Wi-Fi or Hotspot to join.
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
                        <CameraOff size={22} className="text-white/60" />
                      </div>
                      <div className="space-y-1 max-w-[260px]">
                        <p className="text-sm font-semibold text-white">Camera Access Required</p>
                        <p className="text-xs text-white/50 leading-relaxed">
                          {cameraError === 'permission_denied'
                            ? 'Camera permission was denied. Allow camera access in Settings to scan Party QR codes.'
                            : cameraError}
                        </p>
                      </div>
                      <div className="flex flex-col w-full max-w-[200px] gap-2 pt-1">
                        <button
                          onClick={() => {
                            hapticLight();
                            mediaNotificationService.openAppSettings();
                          }}
                          className="w-full py-2.5 rounded-full bg-white text-black font-semibold text-xs active:scale-95 transition-all shadow-md"
                        >
                          Open Settings
                        </button>
                        <button
                          onClick={() => {
                            hapticKeyTick();
                            setJoinTab('keypad');
                          }}
                          className="w-full py-2 rounded-full bg-white/[0.08] hover:bg-white/[0.12] border border-white/15 text-white/80 font-medium text-xs active:scale-95 transition-all"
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
                  <div className="p-3 rounded-2xl bg-red-500/10 border border-red-500/25 flex items-start gap-2.5 animate-in fade-in duration-200">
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
                  onClick={() => handleManualJoin()}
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
