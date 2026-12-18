import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  X, Copy, Check, Edit3, Download, Upload,
  Bell, RefreshCw, Info, ImagePlus, Vibrate, LayoutGrid, Disc3,
  HelpCircle, Mail, Send, ShieldCheck, ChevronRight, MonitorDown, Languages
} from 'lucide-react';
import PureVoiceEmblem from '@/components/ui/PureVoiceEmblem';
import { Capacitor } from '@capacitor/core';
import {
  deleteKaraokeAiPack,
  downloadKaraokeAiPack,
  getKaraokeAiStatus,
  refreshKaraokeAiStatus,
  subscribeKaraokeAiStatus,
  type KaraokeAiPackStatus,
} from '@/services/karaokeAiPack';
import { pwaInstallService } from '@/services/pwaInstall';
import {
  MUSIC_LANGUAGE_OPTIONS,
  getSelectedMusicLanguages,
  setSelectedMusicLanguages,
} from '@/services/saavnApi';
import HelpSupportModal from '@/components/HelpSupportModal';
import PrivacyPolicyModal from '@/components/PrivacyPolicyModal';
import { cn } from '@/lib/utils';
import { getAllPlaylists, getHistory, getSettings, savePlaylist, saveLibrary, saveSettings } from '@/services/offlineStorage';
import type { AetheriaLibrary } from '@/types/music';
import { hapticSelection, hapticSuccess, hapticLight, hapticMedium, isHapticsEnabled, setHapticsEnabled } from '@/services/haptics';
import { registerBackHandler } from '@/services/backHandler';
import { partyClient } from '@/services/partySync';
import { engine } from '@/services/audioEngine';
import {
  APP_VERSION,
  APP_BUILD,
  checkForAppUpdate,
  formatBytesCompact,
  type AppUpdateInfo,
} from '@/services/appUpdate';
import { NativeMediaNotification, mediaNotificationService } from '@/services/mediaNotification';
import AvatarIcon, {
  AVATAR_PRESETS,
  getUserAvatar,
  setUserAvatar,
  setCustomAvatarImage,
  getCustomAvatarImage
} from '@/components/ui/AvatarIcon';

interface ProfileModalProps {
  onClose: () => void;
  onNameChange?: (name: string) => void;
  onAvatarChange?: (avatarId: string) => void;
  onRestoreComplete?: () => void;
  onOpenStandBy?: () => void;
  onOpenUpdate?: (info: AppUpdateInfo) => void;
}

export default function ProfileModal({
  onClose,
  onNameChange,
  onAvatarChange,
  onRestoreComplete,
  onOpenStandBy,
  onOpenUpdate,
}: ProfileModalProps) {
  // Listener ID
  const [listenerId, setListenerId] = useState('');
  const [copiedId, setCopiedId] = useState(false);

  // User Avatar
  const [selectedAvatar, setSelectedAvatar] = useState(() => getUserAvatar());

  // User Name
  const [name, setName] = useState(() => {
    try {
      return localStorage.getItem('veena_party_user_name') || 'Listener';
    } catch (_) {
      return 'Listener';
    }
  });
  const [isEditingName, setIsEditingName] = useState(false);
  const [nameInput, setNameInput] = useState(name);

  // Backup / Restore
  const [backupStatus, setBackupStatus] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const customPhotoRef = useRef<HTMLInputElement>(null);

  // Notification controls toggle
  const [notificationsEnabled, setNotificationsEnabled] = useState(() => {
    try {
      return localStorage.getItem('veena_notifications_enabled') !== 'false';
    } catch (_) {
      return true;
    }
  });
  const [notifPermission, setNotifPermission] = useState<{ granted: boolean; systemEnabled: boolean; runtimeGranted: boolean; sdkInt: number } | null>(null);

  const [musicLangs, setMusicLangs] = useState<string[]>(() => getSelectedMusicLanguages());

  const handleToggleMusicLang = (id: string) => {
    hapticSelection();
    setMusicLangs((prev) => {
      const exists = prev.includes(id);
      if (exists && prev.length === 1) return prev; // Keep at least 1 active
      const next = exists ? prev.filter((x) => x !== id) : [...prev, id];
      setSelectedMusicLanguages(next);
      return next;
    });
  };

  // Haptics & Vibration toggle
  const [hapticsEnabled, setHapticsLocal] = useState(() => isHapticsEnabled());

  // StandBy Auto-Dock toggle
  const [autoStandByEnabled, setAutoStandByEnabled] = useState(() => {
    try {
      return localStorage.getItem('veena_auto_standby') !== 'false';
    } catch {
      return true;
    }
  });

  // Homescreen widget configuration
  const [showWidgetSheet, setShowWidgetSheet] = useState(false);
  const [widgetStatus, setWidgetStatus] = useState<{
    has4x2: boolean;
    count4x2: number;
    has2x2: boolean;
    count2x2: number;
    canPin: boolean;
  }>({
    has4x2: false,
    count4x2: 0,
    has2x2: false,
    count2x2: 0,
    canPin: true,
  });
  const [widgetActionAlert, setWidgetActionAlert] = useState<string | null>(null);

  const isNative = Capacitor.isNativePlatform();

  // PWA Desktop install state (only for web / desktop browsers)
  const [canInstallPwa, setCanInstallPwa] = useState(() => pwaInstallService.canInstall());
  const [pwaInstalled, setPwaInstalled] = useState(() => pwaInstallService.isInstalled());
  const [batteryStatus, setBatteryStatus] = useState<{ supported: boolean; ignored: boolean } | null>(null);

  useEffect(() => {
    return pwaInstallService.subscribe((avail) => {
      setCanInstallPwa(avail);
      setPwaInstalled(pwaInstallService.isInstalled());
    });
  }, []);

  const handleInstallPwa = async () => {
    hapticSelection();
    const success = await pwaInstallService.promptInstall();
    if (success) {
      hapticSuccess();
    }
  };

  const refreshWidgetStatus = useCallback(async () => {
    if (!isNative) return;
    try {
      const status = await NativeMediaNotification.getWidgetStatus();
      if (status) {
        setWidgetStatus(status);
        // Note: we don't force toggle state so user can toggle off anytime
      }
    } catch (e) {
      console.warn('getWidgetStatus error:', e);
    }
  }, [isNative]);

  useEffect(() => {
    if (isNative) {
      refreshWidgetStatus();
      mediaNotificationService.isBatteryOptimizationIgnored().then(setBatteryStatus).catch(() => {});
      mediaNotificationService.hasNotificationPermission().then(setNotifPermission).catch(() => {});
      const onFocusRefresh = () => {
        mediaNotificationService.isBatteryOptimizationIgnored().then(setBatteryStatus).catch(() => {});
        mediaNotificationService.hasNotificationPermission().then(setNotifPermission).catch(() => {});
      };
      window.addEventListener('focus', onFocusRefresh);
      document.addEventListener('visibilitychange', onFocusRefresh);
      return () => {
        window.removeEventListener('focus', onFocusRefresh);
        document.removeEventListener('visibilitychange', onFocusRefresh);
      };
    }
  }, [isNative, refreshWidgetStatus]);

  useEffect(() => {
    if (showWidgetSheet && isNative) {
      refreshWidgetStatus();
    }
  }, [showWidgetSheet, isNative, refreshWidgetStatus]);

  // App release update checking
  const [checkingUpdates, setCheckingUpdates] = useState(false);
  const [updateInfo, setUpdateInfo] = useState<AppUpdateInfo | null>(null);
  const [updateMessage, setUpdateMessage] = useState<string | null>(null);
  const [karaokeAiPack, setKaraokeAiPack] = useState<KaraokeAiPackStatus>(() => getKaraokeAiStatus());

  useEffect(() => {
    const unsub = subscribeKaraokeAiStatus(setKaraokeAiPack);
    void refreshKaraokeAiStatus();
    return unsub;
  }, []);

  // Help & Support Modal state
  const [showHelpModal, setShowHelpModal] = useState(false);
  const [copiedSupportEmail, setCopiedSupportEmail] = useState(false);
  const [showPrivacyModal, setShowPrivacyModal] = useState(false);

  const handleCopySupportEmail = () => {
    let copied = false;
    try {
      const ta = document.createElement('textarea');
      ta.value = 'support@horizonflare.in';
      ta.style.position = 'fixed';
      ta.style.left = '-9999px';
      ta.style.top = '-9999px';
      document.body.appendChild(ta);
      ta.select();
      copied = document.execCommand('copy');
      document.body.removeChild(ta);
    } catch (_) {}

    if (!copied && navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText('support@horizonflare.in').catch(() => {});
      copied = true;
    }

    hapticSuccess();
    setCopiedSupportEmail(true);
    setTimeout(() => setCopiedSupportEmail(false), 2000);
  };

  useEffect(() => {
    let id = localStorage.getItem('veena_audiophile_id');
    if (!id) {
      id =
        'VN-' +
        Math.random().toString(36).substring(2, 6).toUpperCase() +
        '-' +
        Math.random().toString(36).substring(2, 6).toUpperCase();
      localStorage.setItem('veena_audiophile_id', id);
    }
    setListenerId(id);
  }, []);

  const handleCopyId = async () => {
    try {
      await navigator.clipboard.writeText(listenerId);
      hapticSuccess();
      setCopiedId(true);
      setTimeout(() => setCopiedId(false), 2000);
    } catch (_) {}
  };

  const handleSelectAvatar = (avatarId: string) => {
    hapticSelection();
    setSelectedAvatar(avatarId);
    setUserAvatar(avatarId);
    onAvatarChange?.(avatarId);
  };

  const handleCustomPhoto = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = reader.result as string;
      setCustomAvatarImage(dataUrl);
      setSelectedAvatar('custom');
      onAvatarChange?.('custom');
      hapticSuccess();
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  useEffect(() => {
    if (!showWidgetSheet) return;
    return registerBackHandler(() => {
      setShowWidgetSheet(false);
      return true;
    }, 100);
  }, [showWidgetSheet]);

  const handleSaveName = () => {
    const trimmed = nameInput.trim();
    if (trimmed) {
      setName(trimmed);
      try {
        localStorage.setItem('veena_party_user_name', trimmed);
        localStorage.setItem('veena_profile_display_name', trimmed);
        window.dispatchEvent(new Event('storage'));
        window.dispatchEvent(new CustomEvent('veena_profile_name_changed'));
      } catch (_) {}
      partyClient.updateName(trimmed);
      onNameChange?.(trimmed);
      hapticSuccess();
    }
    setIsEditingName(false);
  };

  const handleToggleNotifications = () => {
    hapticSelection();
    setNotificationsEnabled((prev) => {
      const next = !prev;
      mediaNotificationService.setNotificationsEnabled(next);
      if (next && isNative) {
        void mediaNotificationService.ensureNotificationPermission(true).then(() => {
          mediaNotificationService.hasNotificationPermission().then(setNotifPermission).catch(() => {});
        });
      }
      return next;
    });
  };

  const handleToggleHaptics = () => {
    const next = !hapticsEnabled;
    setHapticsLocal(next);
    setHapticsEnabled(next);
    if (next) {
      hapticSuccess();
    }
  };

  const handleToggleAutoStandBy = () => {
    hapticSelection();
    setAutoStandByEnabled((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('veena_auto_standby', String(next));
        window.dispatchEvent(new CustomEvent('veena_auto_standby_changed', { detail: { enabled: next } }));
      } catch (_) {}
      return next;
    });
  };

  const handlePinWidget = async (type: '4x2' | '2x2') => {
    hapticSelection();
    try {
      const res = await NativeMediaNotification.requestPinWidget({ type });
      await refreshWidgetStatus();
      if (res?.alreadyExists) {
        hapticLight();
        setWidgetActionAlert(`A ${type === '4x2' ? '4 × 2' : '2 × 2'} widget is already active on your homescreen.`);
        return;
      }
      if (res?.requested) {
        hapticSuccess();
        setWidgetActionAlert(`Pin prompt sent for the ${type === '4x2' ? '4 × 2' : '2 × 2'} widget.`);
      } else if (!res?.supported) {
        setWidgetActionAlert(
          'Your launcher does not support one-tap pinning. Touch and hold an empty space on your homescreen, choose Widgets, and select Veena.'
        );
      }
    } catch (e) {
      console.warn('handlePinWidget error:', e);
    }
  };

  useEffect(() => {
    let active = true;
    checkForAppUpdate({ force: true })
      .then((info) => {
        if (!active) return;
        setUpdateInfo(info);
        if (info.status === 'update_available') {
          setUpdateMessage(`Update v${info.latestVersion} available`);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const handleCheckUpdates = async () => {
    hapticSelection();
    setCheckingUpdates(true);
    setUpdateMessage(null);
    try {
      const info = await checkForAppUpdate({ force: true });
      setUpdateInfo(info);
      if (info.status === 'update_available') {
        setUpdateMessage(`VEENA v${info.latestVersion} is ready to download.`);
        hapticSuccess();
      } else if (info.status === 'up_to_date') {
        setUpdateMessage(`You are on the latest version (v${info.currentVersion}).`);
        hapticLight();
      } else {
        setUpdateMessage(`Current build ${APP_VERSION} • offline or release check unavailable.`);
        hapticLight();
      }
    } finally {
      setCheckingUpdates(false);
    }
  };

  const buildBackupPayload = async (): Promise<AetheriaLibrary> => {
    const playlists = await getAllPlaylists();
    const history = await getHistory(500);
    const settings = (await getSettings()) || {
      quality: 'lossless',
      losslessHz: 96000,
      crossfade: 2,
      gapless: true,
      eqEnabled: engine.getEqEnabled(),
      eqBands: engine.getEqGains(),
      eqPreset: (engine.getEqPreset() as AetheriaLibrary['settings']['eqPreset']) || 'flat',
      partyName: name,
      visualizerMode: 'wave',
    };

    return {
      audiophileId: listenerId,
      playlists,
      likedTracks: [],
      listeningHistory: history,
      persona: null,
      settings,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
  };

  const handleExportFile = async () => {
    hapticLight();
    setLoading(true);
    setBackupStatus(null);
    try {
      const payload = await buildBackupPayload();
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `VEENA-Backup-${name.replace(/\s+/g, '_')}-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      hapticSuccess();
      setBackupStatus('Backup exported.');
    } catch (e: any) {
      setBackupStatus('Export failed: ' + (e.message || 'Error'));
    } finally {
      setLoading(false);
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    hapticLight();
    setLoading(true);
    setBackupStatus(null);
    try {
      const text = await file.text();
      const data = JSON.parse(text) as AetheriaLibrary;

      if (data.playlists && Array.isArray(data.playlists)) {
        for (const pl of data.playlists) {
          await savePlaylist(pl, { allowAutoSuffix: true });
        }
      }
      if (data.settings) {
        await saveSettings(data.settings);
        await saveLibrary(data);
        if (data.settings.quality) engine.setQuality(data.settings.quality);
        if (data.settings.losslessHz) engine.setLosslessHz(data.settings.losslessHz);
        if (data.settings.eqEnabled !== undefined) engine.setEqualizerEnabled(data.settings.eqEnabled);
        if (data.settings.eqPreset || Array.isArray(data.settings.eqBands)) {
          engine.applyEqPreset(data.settings.eqPreset || 'custom', data.settings.eqBands);
        }
      }

      hapticSuccess();
      setBackupStatus(`Restored ${data.playlists?.length || 0} playlists.`);
      onRestoreComplete?.();
    } catch (err: any) {
      setBackupStatus('Restore failed: Invalid file.');
    } finally {
      setLoading(false);
      e.target.value = '';
    }
  };

  return (
    <div
      className="fixed inset-0 z-[200] flex items-end landscape:items-center sm:items-center justify-center p-0 landscape:p-3 sm:p-4 select-none veena-fade-in"
      role="dialog"
      aria-modal="true"
      aria-label="Profile"
    >
      {/* Translucent Backdrop */}
      <div
        className="absolute inset-0 bg-black/70 backdrop-blur-xl"
        onClick={() => {
          hapticLight();
          onClose();
        }}
      />

      {/* Modal Sheet: Obsidian Liquid Glass Dual-Pane in Landscape/Desktop */}
      <div
        onClick={(e) => e.stopPropagation()}
        className={cn(
          'relative z-10 w-full max-w-md landscape:max-w-4xl md:max-w-3xl max-h-[92vh] rounded-t-3xl landscape:rounded-3xl sm:rounded-3xl',
          'veena-liquid-sheet veena-sheet-in',
          'flex flex-col overflow-hidden'
        )}
      >
        {/* Specular top rim */}
        <div className="absolute top-0 left-8 right-8 h-px bg-gradient-to-r from-transparent via-white/30 to-transparent pointer-events-none" />

        {/* Drag Pill */}
        <div className="flex justify-center pt-2 sm:hidden landscape:hidden">
          <div className="w-10 h-1 rounded-full bg-white/20" />
        </div>

        {/* Header */}
        <div className="flex items-center justify-between border-b border-white/[0.08] px-4 sm:px-6 py-3 flex-shrink-0">
          <h2 className="text-white font-bold text-base tracking-tight">Account & Profile</h2>
          <button
            onClick={() => {
              hapticLight();
              onClose();
            }}
            className="w-8 h-8 rounded-full bg-white/[0.08] hover:bg-white/[0.15] border border-white/15 flex items-center justify-center text-white/70 hover:text-white transition-all active:scale-90"
            aria-label="Close"
          >
            <X size={15} />
          </button>
        </div>

        {/* Scrollable Dual-Column Body in Landscape / Desktop */}
        <div className="p-4 sm:p-5 overflow-y-auto scrollbar-none flex-1 min-h-0 landscape:grid landscape:grid-cols-2 md:grid md:grid-cols-2 gap-4 space-y-4 landscape:space-y-0 md:space-y-0">
          {/* ── LEFT COLUMN: Identity, Avatar & Backup ── */}
          <div className="space-y-4">
            {/* ── 1. USER IDENTITY & MONOCHROME AVATAR ──────────────────── */}
        <div className="rounded-2xl veena-liquid-panel p-4 space-y-3.5">
          <div className="flex items-center gap-4">
            {/* Minimalist Avatar Frame */}
            <div className="relative w-14 h-14 rounded-2xl bg-white/[0.04] border border-white/[0.12] shadow-sm flex items-center justify-center flex-shrink-0 overflow-hidden">
              <AvatarIcon id={selectedAvatar} size={24} />
            </div>

            {/* Name & ID */}
            <div className="flex-1 min-w-0 space-y-1">
              {isEditingName ? (
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={nameInput}
                    onChange={(e) => setNameInput(e.target.value)}
                    className="bg-white/10 text-white font-bold text-sm px-2.5 py-1 rounded-xl outline-none border border-white/25 w-full"
                    autoFocus
                    onKeyDown={(e) => e.key === 'Enter' && handleSaveName()}
                  />
                  <button
                    onClick={handleSaveName}
                    className="px-3 py-1 rounded-xl bg-white text-black text-xs font-bold active:scale-95 transition-all"
                  >
                    Save
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    hapticLight();
                    setNameInput(name);
                    setIsEditingName(true);
                  }}
                  className="flex items-center gap-2 cursor-pointer group text-left p-0 bg-transparent border-0 outline-none"
                >
                  <h3 className="text-white font-bold text-base tracking-tight truncate group-hover:text-white/80">
                    {name}
                  </h3>
                  <span className="p-1 rounded-full text-white/40 group-hover:text-white transition-colors">
                    <Edit3 size={12} />
                  </span>
                </button>
              )}

              {/* Listener ID */}
              <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
                <span className="text-[10px] sm:text-[11px] font-mono text-white/40 tracking-tight sm:tracking-wider truncate">
                  ID: {listenerId}
                </span>
                <button
                  onClick={handleCopyId}
                  className="p-1 rounded text-white/40 hover:text-white transition-colors flex-shrink-0"
                  title="Copy ID"
                >
                  {copiedId ? <Check size={11} className="text-emerald-400" /> : <Copy size={11} />}
                </button>
              </div>
            </div>
          </div>

          {/* Minimal Avatar Selector (Monochrome & Custom) */}
          <div className="pt-2.5 border-t border-white/[0.08] flex items-center gap-2 overflow-x-auto pb-1 scrollbar-none">
            {/* Custom Photo Upload Button */}
            <input
              type="file"
              ref={customPhotoRef}
              accept="image/*"
              onChange={handleCustomPhoto}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => {
                hapticLight();
                customPhotoRef.current?.click();
              }}
              className={cn(
                'flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium transition-all active:scale-95 flex-shrink-0',
                selectedAvatar === 'custom'
                  ? 'bg-white text-black font-semibold shadow-sm'
                  : 'bg-white/[0.06] hover:bg-white/[0.12] border border-white/15 text-white/70'
              )}
            >
              <ImagePlus size={13} />
              <span>Custom Photo</span>
            </button>

            {/* Monochrome Presets */}
            {AVATAR_PRESETS.map((preset) => {
              const isSelected = preset.id === selectedAvatar;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => handleSelectAvatar(preset.id)}
                  className={cn(
                    'w-9 h-9 rounded-xl flex items-center justify-center transition-all active:scale-95 flex-shrink-0',
                    isSelected
                      ? 'bg-white/25 border border-white/40 shadow-sm'
                      : 'bg-white/[0.06] hover:bg-white/[0.12] border border-white/15'
                  )}
                  title={preset.name}
                >
                  <AvatarIcon id={preset.id} size={15} />
                </button>
              );
            })}
          </div>
        </div>

        {/* ── 2. BACKUP & RESTORE ───────────────────────────────────── */}
        <div className="space-y-2">
          <p className="text-white/40 text-[10px] font-bold tracking-widest uppercase px-1">
            Downloads & Backup
          </p>

          <input
            type="file"
            ref={fileInputRef}
            accept=".json"
            onChange={handleFileChange}
            className="hidden"
          />

          <div className="grid grid-cols-1 min-[360px]:grid-cols-2 gap-2 sm:gap-2.5">
            <button
              onClick={handleExportFile}
              disabled={loading}
              className="flex items-center gap-2 sm:gap-2.5 p-2.5 sm:p-3 rounded-2xl veena-liquid-panel hover:bg-white/[0.05] active:scale-95 transition-all text-left"
            >
              <div className="w-7 h-7 rounded-lg bg-white/[0.04] border border-white/10 flex items-center justify-center text-white/80 flex-shrink-0">
                <Download size={13} />
              </div>
              <div className="min-w-0">
                <p className="text-white font-semibold text-xs truncate">Export Backup</p>
                <p className="text-white/40 text-[10px] truncate">Save library .json</p>
              </div>
            </button>

            <button
              onClick={() => {
                hapticLight();
                fileInputRef.current?.click();
              }}
              disabled={loading}
              className="flex items-center gap-2 sm:gap-2.5 p-2.5 sm:p-3 rounded-2xl veena-liquid-panel hover:bg-white/[0.05] active:scale-95 transition-all text-left"
            >
              <div className="w-7 h-7 rounded-lg bg-white/[0.04] border border-white/10 flex items-center justify-center text-white/80 flex-shrink-0">
                <Upload size={13} />
              </div>
              <div className="min-w-0">
                <p className="text-white font-semibold text-xs truncate">Restore Library</p>
                <p className="text-white/40 text-[10px] truncate">Load from file</p>
              </div>
            </button>
          </div>

          {backupStatus && (
            <div className="p-2 rounded-xl bg-white/[0.06] border border-white/15 text-xs text-center text-white/80">
              {backupStatus}
            </div>
          )}
        </div>
        </div>

        {/* ── RIGHT COLUMN: Preferences, Help & Brand ── */}
        <div className="space-y-4">
          {/* ── 3. PREFERENCES ────────────────────────────────────────── */}
          <div className="space-y-2">
            <p className="text-white/40 text-[10px] font-bold tracking-widest uppercase px-1">
              System & Playback
            </p>

            <div className="rounded-2xl veena-liquid-panel overflow-hidden divide-y divide-white/[0.06]">
              {/* Notifications */}
              <div className="flex items-center justify-between gap-2 p-3">
                <div className="flex items-center gap-2.5 min-w-0 flex-1">
                  <div className="w-7 h-7 rounded-lg bg-white/[0.04] flex items-center justify-center text-white/70 flex-shrink-0">
                    <Bell size={13} />
                  </div>
                  <div className="min-w-0">
                    <p className="text-white font-semibold text-xs truncate">Media Notifications</p>
                    <p className={cn(
                      'text-[10px] truncate',
                      isNative && notificationsEnabled && notifPermission && !notifPermission.granted
                        ? 'text-amber-300/80'
                        : 'text-white/40'
                    )}>
                      {isNative && notificationsEnabled && notifPermission && !notifPermission.granted
                        ? 'Blocked by system — enable to show player'
                        : 'Lock screen transport controls'}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 flex-shrink-0">
                  {isNative && notificationsEnabled && notifPermission && !notifPermission.granted && (
                    <button
                      onClick={() => {
                        hapticSelection();
                        void mediaNotificationService.ensureNotificationPermission(true).then(() => {
                          mediaNotificationService.hasNotificationPermission().then(setNotifPermission).catch(() => {});
                        });
                      }}
                      className="px-2.5 py-1 rounded-full bg-white/[0.08] hover:bg-white/[0.14] border border-white/15 text-[10px] font-medium text-white/90 whitespace-nowrap active:scale-95 transition-all"
                    >
                      Enable
                    </button>
                  )}

                  <button
                    onClick={handleToggleNotifications}
                    className={cn(
                      'veena-toggle w-10 h-5 rounded-full transition-colors relative flex items-center px-0.5',
                      notificationsEnabled ? 'bg-white' : 'bg-white/20'
                    )}
                    role="switch"
                    aria-checked={notificationsEnabled}
                    aria-label="Toggle media notifications"
                  >
                    <div
                      className={cn(
                        'veena-toggle-travel w-4 h-4 rounded-full transition-transform',
                        notificationsEnabled ? 'translate-x-5 [--veena-thumb-color:#000]' : 'translate-x-0 [--veena-thumb-color:rgba(255,255,255,0.6)]'
                      )}
                    ><span className="veena-toggle-thumb" /></div>
                  </button>
                </div>
              </div>

              {/* Haptics & Vibration */}
              <div className="flex items-center justify-between p-3">
                <div className="flex items-center gap-2.5">
                  <div className="w-7 h-7 rounded-lg bg-white/[0.08] flex items-center justify-center text-white/70">
                    <Vibrate size={13} />
                  </div>
                  <div>
                    <p className="text-white font-semibold text-xs">Haptics & Vibration</p>
                    <p className="text-white/40 text-[10px]">Tactile feedback for controls & page end</p>
                  </div>
                </div>

                <button
                  onClick={handleToggleHaptics}
                  className={cn(
                    'veena-toggle w-10 h-5 rounded-full transition-colors relative flex items-center px-0.5',
                    hapticsEnabled ? 'bg-white' : 'bg-white/20'
                  )}
                  role="switch"
                  aria-checked={hapticsEnabled}
                  aria-label="Toggle haptics and vibration"
                >
                  <div
                    className={cn(
                      'veena-toggle-travel w-4 h-4 rounded-full transition-transform',
                      hapticsEnabled ? 'translate-x-5 [--veena-thumb-color:#000]' : 'translate-x-0 [--veena-thumb-color:rgba(255,255,255,0.6)]'
                    )}
                  ><span className="veena-toggle-thumb" /></div>
                </button>
              </div>

              {/* StandBy Auto-Dock Mode */}
              <div className="flex items-center justify-between p-3">
                <div className="flex items-center gap-2.5">
                  <div className="w-7 h-7 rounded-lg bg-white/[0.08] flex items-center justify-center text-white/70">
                    <LayoutGrid size={13} />
                  </div>
                  <div>
                    <p className="text-white font-semibold text-xs">StandBy Auto-Dock</p>
                    <p className="text-white/40 text-[10px]">Auto clock dock in landscape</p>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  {onOpenStandBy && (
                    <button
                      onClick={() => {
                        hapticSelection();
                        onClose();
                        onOpenStandBy();
                      }}
                      className="px-2 py-0.5 rounded-full bg-white/[0.08] hover:bg-white/[0.14] border border-white/15 text-[10px] font-medium text-white/80 active:scale-95 transition-all"
                      title="Launch StandBy Dock Now"
                    >
                      Open
                    </button>
                  )}
                  <button
                    onClick={handleToggleAutoStandBy}
                    className={cn(
                      'veena-toggle w-10 h-5 rounded-full transition-colors relative flex items-center px-0.5',
                      autoStandByEnabled ? 'bg-white' : 'bg-white/20'
                    )}
                    role="switch"
                    aria-checked={autoStandByEnabled}
                    aria-label="Toggle StandBy Auto-Dock"
                  >
                    <div
                      className={cn(
                        'veena-toggle-travel w-4 h-4 rounded-full transition-transform',
                        autoStandByEnabled ? 'translate-x-5 [--veena-thumb-color:#000]' : 'translate-x-0 [--veena-thumb-color:rgba(255,255,255,0.6)]'
                      )}
                    ><span className="veena-toggle-thumb" /></div>
                  </button>
                </div>
              </div>

              {karaokeAiPack.supported && (
              <div className="flex items-center justify-between gap-2 p-3">
                <div className="flex items-center gap-2.5 min-w-0 flex-1">
                  <div className="w-7 h-7 rounded-lg bg-white/[0.06] flex items-center justify-center text-white/75 flex-shrink-0">
                    <PureVoiceEmblem
                      size={14}
                      state={karaokeAiPack.downloading ? 'syncing' : karaokeAiPack.downloaded ? 'active' : 'idle'}
                    />
                  </div>
                  <div className="min-w-0">
                    <p className="text-white font-semibold text-xs truncate">PureVoice Engine</p>
                    <p className="text-white/40 text-[10px] truncate">
                      {karaokeAiPack.downloading
                        ? `Downloading… ${karaokeAiPack.progress}%`
                        : karaokeAiPack.downloaded
                          ? `${formatBytesCompact(karaokeAiPack.sizeBytes)} cached offline`
                          : 'Open-Unmix · ~34 MB'}
                    </p>
                  </div>
                </div>

                {karaokeAiPack.downloaded ? (
                  <button
                    onClick={() => {
                      hapticLight();
                      void engine.setKaraokeAiActive(false).then(() => deleteKaraokeAiPack());
                    }}
                    className="px-2.5 py-1 rounded-full bg-white/[0.06] hover:bg-red-500/20 border border-white/12 text-[10px] font-medium text-white/75 hover:text-red-300 whitespace-nowrap active:scale-95 transition-all"
                  >
                    Remove
                  </button>
                ) : (
                  <button
                    disabled={karaokeAiPack.downloading}
                    onClick={() => {
                      hapticSelection();
                      void downloadKaraokeAiPack();
                    }}
                    className="px-2.5 py-1 rounded-full bg-white/[0.08] hover:bg-white/[0.14] border border-white/15 text-[10px] font-medium text-white/90 whitespace-nowrap active:scale-95 disabled:opacity-50 transition-all"
                  >
                    {karaokeAiPack.downloading ? `${karaokeAiPack.progress}%` : 'Download'}
                  </button>
                )}
              </div>

              )}
              {/* Homescreen Widgets (Shown ONLY in Native Android App) */}
              {isNative && (
                <div className="flex items-center justify-between gap-2 p-3 border-t border-white/[0.04]">
                  <div className="flex items-center gap-2.5 min-w-0 flex-1">
                    <div className="w-7 h-7 rounded-lg bg-amber-500/10 border border-amber-500/20 flex items-center justify-center text-[#D4AF37] flex-shrink-0">
                      <Disc3 size={13} />
                    </div>
                    <div className="min-w-0">
                      <p className="text-white font-semibold text-xs truncate">Homescreen Widgets</p>
                      <p className="text-white/40 text-[10px] truncate">Obsidian acoustic glass suite</p>
                    </div>
                  </div>

                  <button
                    onClick={() => {
                      hapticSelection();
                      setShowWidgetSheet(true);
                    }}
                    className="px-2.5 py-1 rounded-full bg-white/[0.08] hover:bg-white/[0.14] border border-white/15 text-[10px] font-medium text-white/90 whitespace-nowrap flex-shrink-0 active:scale-95 transition-all flex items-center gap-1"
                    title="Configure Homescreen Widgets"
                  >
                    <span>Configure</span>
                    <ChevronRight size={11} className="text-white/50" />
                  </button>
                </div>
              )}

              {/* Background Playback / Battery Optimization (Native Android) */}
              {isNative && batteryStatus?.supported && (
                <div className="flex items-center justify-between gap-2 p-3 border-t border-white/[0.04]">
                  <div className="flex items-center gap-2.5 min-w-0 flex-1">
                    <div className="w-7 h-7 rounded-lg bg-white/[0.08] flex items-center justify-center text-white/75 flex-shrink-0">
                      <ShieldCheck size={13} />
                    </div>
                    <div className="min-w-0">
                      <p className="text-white font-semibold text-xs truncate">Background Playback</p>
                      <p className="text-white/40 text-[10px] truncate">
                        {batteryStatus.ignored ? 'Unrestricted battery enabled' : 'Allow unrestricted for screen-off play'}
                      </p>
                    </div>
                  </div>

                  {batteryStatus.ignored ? (
                    <span className="text-[11px] font-medium text-emerald-400/90 flex-shrink-0 pr-1">
                      Unrestricted
                    </span>
                  ) : (
                    <button
                      onClick={() => {
                        hapticSelection();
                        void mediaNotificationService.requestIgnoreBatteryOptimization();
                      }}
                      className="px-2.5 py-1 rounded-full bg-white/[0.08] hover:bg-white/[0.14] border border-white/15 text-[10px] font-medium text-white/90 whitespace-nowrap flex-shrink-0 active:scale-95 transition-all"
                    >
                      Allow
                    </button>
                  )}
                </div>
              )}

              {/* Install Desktop App (Shown ONLY on Web Browser / Desktop) */}
              {!isNative && !pwaInstalled && (
                <div className="flex items-center justify-between gap-2 p-3 border-t border-white/[0.04]">
                  <div className="flex items-center gap-2.5 min-w-0 flex-1">
                    <div className="w-7 h-7 rounded-lg bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center text-emerald-400 flex-shrink-0">
                      <MonitorDown size={13} />
                    </div>
                    <div className="min-w-0">
                      <p className="text-white font-semibold text-xs truncate">Install Desktop App</p>
                      <p className="text-white/40 text-[10px] truncate">Windows, macOS & Linux standalone app</p>
                    </div>
                  </div>

                  <button
                    onClick={handleInstallPwa}
                    className="px-2.5 py-1 rounded-full bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-[10px] font-semibold text-emerald-400 whitespace-nowrap flex-shrink-0 active:scale-95 transition-all flex items-center gap-1"
                    title="Install Desktop App"
                  >
                    <Download size={10} />
                    <span>Install</span>
                  </button>
                </div>
              )}

              {/* Music Languages Preference */}
              <div className="p-3 border-t border-white/[0.04] space-y-2">
                <div className="flex items-center gap-2.5">
                  <div className="w-7 h-7 rounded-lg bg-white/[0.08] flex items-center justify-center text-[#FA2D48]">
                    <Languages size={13} />
                  </div>
                  <div>
                    <p className="text-white font-semibold text-xs">Music Languages</p>
                    <p className="text-white/40 text-[10px]">Personalizes charts, mixes & discovery feeds</p>
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5 pt-0.5">
                  {MUSIC_LANGUAGE_OPTIONS.map((lang) => {
                    const active = musicLangs.includes(lang.id);
                    return (
                      <button
                        key={lang.id}
                        onClick={() => handleToggleMusicLang(lang.id)}
                        className={cn(
                          'px-2.5 py-1 rounded-full text-[11px] font-semibold transition-all active:scale-95 border',
                          active
                            ? 'bg-[#FA2D48]/20 border-[#FA2D48]/50 text-white shadow-sm'
                            : 'bg-white/[0.05] border-white/10 text-white/55 hover:text-white'
                        )}
                      >
                        {lang.label}
                      </button>
                    );
                  })}
                </div>
              </div>

            {/* App Version */}
            <div className="p-3 border-t border-white/[0.04] space-y-2.5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <div className="w-7 h-7 rounded-lg bg-white/[0.08] flex items-center justify-center text-white/70">
                    <Info size={13} />
                  </div>
                  <div>
                    <div className="flex items-center gap-1.5">
                      <p className="text-white font-semibold text-xs">Version {APP_VERSION}</p>
                      {updateInfo?.status === 'update_available' && (
                        <span className="text-[10px] font-medium text-[#D4AF37]">
                          · v{updateInfo.latestVersion} available
                        </span>
                      )}
                    </div>
                    <p className="text-white/40 text-[10px] font-mono">{APP_BUILD}</p>
                  </div>
                </div>

                <button
                  onClick={handleCheckUpdates}
                  disabled={checkingUpdates}
                  className="px-2.5 py-1 rounded-full bg-white/[0.08] hover:bg-white/[0.14] border border-white/15 text-[11px] font-medium text-white/80 active:scale-95 transition-all flex items-center gap-1.5"
                >
                  <RefreshCw size={10} className={checkingUpdates ? 'animate-spin' : ''} />
                  <span>{checkingUpdates ? 'Checking…' : 'Check'}</span>
                </button>
              </div>

              {updateInfo?.status === 'update_available' && (
                <div className="rounded-xl bg-white/[0.03] border border-white/[0.09] p-3 space-y-2.5 veena-fade-in">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-white font-medium text-[11.5px]">
                      VEENA v{updateInfo.latestVersion}
                      {updateInfo.sizeBytes ? ` · ${formatBytesCompact(updateInfo.sizeBytes)}` : ''}
                    </p>
                  </div>
                  {updateInfo.notes && (
                    <p className="text-white/55 text-[10.5px] leading-relaxed line-clamp-2">
                      {updateInfo.notes}
                    </p>
                  )}
                  <div className="flex items-center gap-2 pt-0.5">
                    {onOpenUpdate ? (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            hapticMedium();
                            onOpenUpdate(updateInfo);
                          }}
                          className="flex-1 flex items-center justify-center py-1.5 px-3 rounded-lg bg-[#F5F2EB] hover:bg-white text-[#0A0A0C] font-semibold text-[11px] active:scale-95 transition-all"
                        >
                          Update Now
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            hapticLight();
                            onOpenUpdate(updateInfo);
                          }}
                          className="py-1.5 px-2.5 rounded-lg bg-white/[0.07] hover:bg-white/[0.12] text-white/75 font-medium text-[11px] whitespace-nowrap active:scale-95 transition-all"
                        >
                          Release Notes
                        </button>
                      </>
                    ) : (
                      <a
                        href={updateInfo.downloadUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={() => hapticMedium()}
                        className="flex-1 flex items-center justify-center py-1.5 px-3 rounded-lg bg-[#F5F2EB] hover:bg-white text-[#0A0A0C] font-semibold text-[11px] active:scale-95 transition-all"
                      >
                        Update Now
                      </a>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>

          {updateMessage && updateInfo?.status !== 'update_available' && (
            <p className="text-center text-xs text-white/80 font-medium veena-fade-in">
              {updateMessage}
            </p>
          )}
        </div>

        {/* ── 4. HELP & SUPPORT ─────────────────────────────────────── */}
        <div className="space-y-2">
          <p className="text-white/40 text-[10px] font-bold tracking-widest uppercase px-1">
            Help & Support
          </p>

          <div className="rounded-2xl veena-liquid-panel overflow-hidden divide-y divide-white/[0.06]">
            {/* Help / Suggestion Interactive Sheet Trigger */}
            <button
              onClick={() => {
                hapticSelection();
                setShowHelpModal(true);
              }}
              className="w-full flex items-center justify-between gap-2 p-3 hover:bg-white/[0.04] transition-colors text-left group active:scale-[0.99]"
            >
              <div className="flex items-center gap-2.5 min-w-0 flex-1">
                <div className="w-7 h-7 rounded-lg bg-gradient-to-br from-[#FA2D48]/20 to-white/10 border border-[#FA2D48]/30 flex items-center justify-center text-[#FA2D48] flex-shrink-0">
                  <HelpCircle size={13} />
                </div>
                <div className="min-w-0">
                  <p className="text-white font-semibold text-xs truncate">Help & Suggestions</p>
                  <p className="text-white/40 text-[10px] truncate">Ask for assistance or submit feature ideas</p>
                </div>
              </div>

              <div className="flex items-center gap-1.5 flex-shrink-0">
                <span className="px-2.5 py-1 rounded-full bg-white/[0.08] group-hover:bg-white/[0.14] border border-white/15 text-[11px] font-semibold text-white/90 whitespace-nowrap transition-all flex items-center gap-1">
                  <span>Get Help</span>
                </span>
              </div>
            </button>

            {/* Direct Support Email Row */}
            <div className="flex items-center justify-between p-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-7 h-7 rounded-lg bg-white/[0.08] flex items-center justify-center text-white/70 flex-shrink-0">
                  <Mail size={13} />
                </div>
                <div className="min-w-0">
                  <p className="text-white font-semibold text-xs truncate">support@horizonflare.in</p>
                  <p className="text-white/40 text-[10px]">Official Support Email</p>
                </div>
              </div>

              <div className="flex items-center gap-1.5 flex-shrink-0">
                <button
                  onClick={handleCopySupportEmail}
                  className="px-2 py-1 rounded-full bg-white/[0.08] hover:bg-white/[0.14] border border-white/15 text-[11px] font-medium text-white/80 active:scale-95 transition-all flex items-center gap-1"
                  title="Copy support email"
                >
                  {copiedSupportEmail ? (
                    <>
                      <Check size={11} className="text-emerald-400" />
                      <span className="text-emerald-400 text-[10px]">Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy size={11} />
                      <span className="text-[10px]">Copy</span>
                    </>
                  )}
                </button>

                <a
                  href="mailto:support@horizonflare.in?subject=VEENA%20Support%20%26%20Feedback"
                  onClick={() => hapticLight()}
                  className="px-2.5 py-1 rounded-full bg-[#FA2D48]/20 hover:bg-[#FA2D48]/30 border border-[#FA2D48]/40 text-[10px] font-semibold text-[#FA2D48] active:scale-95 transition-all flex items-center gap-1"
                >
                  <Send size={10} />
                  <span>Email</span>
                </a>
              </div>
            </div>
          </div>
        </div>

        {/* ── 5. PRIVACY POLICY LINK & BRAND FOOTER ─────────────────── */}
        <div className="pt-2 pb-0.5 flex flex-col items-center justify-center space-y-1.5 text-center select-none border-t border-white/[0.08]">
          {/* Discreet Privacy & Legal Link */}
          <button
            onClick={() => {
              hapticLight();
              setShowPrivacyModal(true);
            }}
            className="flex items-center gap-1.5 text-[11px] font-medium text-white/50 hover:text-white/80 active:scale-95 transition-all py-1 px-3 rounded-full hover:bg-white/[0.05]"
          >
            <ShieldCheck size={12} className="text-[#FA2D48]" />
            <span>Privacy Policy & Legal Terms</span>
          </button>

          {/* Flare Acoustic Engine */}
          <div className="flex flex-col items-center justify-center pt-0.5">
            <span
              className="text-xs font-extrabold tracking-[0.18em] text-white/90 uppercase"
              style={{
                textShadow: '0 1px 1px rgba(255, 255, 255, 0.4), 0 -1px 1px rgba(0, 0, 0, 0.9)',
              }}
            >
              Flare Acoustic Engine
            </span>
          </div>

          {/* Curated at Horizon Flare India */}
          <p className="text-white/50 text-xs font-normal tracking-wide">
            Sound beyond the soul.
          </p>
          <p className="text-white/35 text-[11px] font-normal tracking-wide">
            Curated at Horizon Flare India
          </p>
        </div>
        </div>
        </div>
      </div>

      {/* Interactive Help & Support Modal */}
      {showHelpModal && (
        <HelpSupportModal
          onClose={() => setShowHelpModal(false)}
          listenerId={listenerId}
          userName={name}
          appVersion={APP_VERSION}
          appBuild={APP_BUILD}
        />
      )}

      {/* Official Privacy & Legal Policy Modal */}
      {showPrivacyModal && (
        <PrivacyPolicyModal onClose={() => setShowPrivacyModal(false)} />
      )}

      {/* Homescreen Widget Configuration Sheet */}
      {showWidgetSheet && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Homescreen Widgets"
          className="fixed inset-0 z-[60] bg-black/75 backdrop-blur-md flex items-end landscape:items-center sm:items-center justify-center p-0 landscape:p-3 sm:p-4 veena-fade-in"
          onClick={() => setShowWidgetSheet(false)}
        >
          <div 
            className="w-full sm:max-w-md veena-liquid-sheet veena-sheet-in rounded-t-[32px] landscape:rounded-[32px] sm:rounded-[32px] p-6 flex flex-col gap-5 max-h-[85vh] overflow-y-auto relative"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="flex items-center justify-between pb-1">
              <div>
                <h3 className="text-base font-semibold text-white tracking-tight">Homescreen Widgets</h3>
                <p className="text-xs text-white/40 mt-0.5">Control playback from your homescreen</p>
              </div>
              <button
                onClick={() => {
                  hapticLight();
                  setShowWidgetSheet(false);
                }}
                className="w-8 h-8 rounded-full bg-white/[0.08] hover:bg-white/[0.14] border border-white/10 flex items-center justify-center text-white/60 hover:text-white transition-all active:scale-95"
                aria-label="Close"
              >
                <X size={15} />
              </button>
            </div>

            {/* Grouped Inset List */}
            <div className="rounded-2xl bg-white/[0.04] border border-white/[0.08] divide-y divide-white/[0.06] overflow-hidden">
              {/* 4x2 Panoramic Horizon Row */}
              <div className="p-4 flex items-center justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="text-white text-sm font-semibold">4 × 2 Panoramic</span>
                    {widgetStatus.has4x2 && (
                      <span className="px-1.5 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 text-[10px] font-mono font-medium tracking-tight">
                        {widgetStatus.count4x2 > 1 ? `ACTIVE (${widgetStatus.count4x2})` : 'ACTIVE'}
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-white/45 mt-0.5 leading-snug">
                    Panoramic console with grooved vinyl disc, progress scrubber, and transport controls.
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => handlePinWidget('4x2')}
                  className={cn(
                    'px-3.5 py-1.5 rounded-full text-xs font-semibold transition-all active:scale-95 flex-shrink-0 border',
                    widgetStatus.has4x2
                      ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                      : 'bg-[#FA2D48] border-[#FA2D48]/50 text-white shadow-sm'
                  )}
                >
                  {widgetStatus.has4x2 ? 'Pinned' : 'Add Widget'}
                </button>
              </div>

              {/* 2x2 Compact Jewel Row */}
              <div className="p-4 flex items-center justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="text-white text-sm font-semibold">2 × 2 Compact</span>
                    {widgetStatus.has2x2 && (
                      <span className="px-1.5 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 text-[10px] font-mono font-medium tracking-tight">
                        {widgetStatus.count2x2 > 1 ? `ACTIVE (${widgetStatus.count2x2})` : 'ACTIVE'}
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-white/45 mt-0.5 leading-snug">
                    Square jewel case featuring emerging vinyl record with central playback controls.
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => handlePinWidget('2x2')}
                  className={cn(
                    'px-3.5 py-1.5 rounded-full text-xs font-semibold transition-all active:scale-95 flex-shrink-0 border',
                    widgetStatus.has2x2
                      ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                      : 'bg-[#FA2D48] border-[#FA2D48]/50 text-white shadow-sm'
                  )}
                >
                  {widgetStatus.has2x2 ? 'Pinned' : 'Add Widget'}
                </button>
              </div>
            </div>

            {/* Status Notice */}
            {widgetActionAlert && (
              <div className="p-3.5 rounded-2xl bg-white/[0.06] border border-white/15 flex items-start gap-3 veena-fade-in">
                <Info size={15} className="text-amber-400 shrink-0 mt-0.5" />
                <div className="min-w-0 flex-1">
                  <p className="text-xs text-white/85 leading-relaxed">{widgetActionAlert}</p>
                </div>
                <button
                  onClick={() => setWidgetActionAlert(null)}
                  className="text-[11px] font-medium text-white/50 hover:text-white shrink-0 ml-1"
                >
                  Dismiss
                </button>
              </div>
            )}

            {/* Footnote */}
            <p className="text-[11px] text-white/40 leading-relaxed px-1">
              Maximum 1 widget per size category.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
