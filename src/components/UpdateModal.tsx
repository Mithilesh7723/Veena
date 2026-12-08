import React, { useState, useEffect } from 'react';
import { Sparkles, Download, X, ShieldCheck, ExternalLink, AlertCircle, CheckCircle2 } from 'lucide-react';
import {
  downloadAndInstallAppUpdate,
  installCachedAppUpdate,
  formatBytesCompact,
  type AppUpdateInfo,
  type UpdateDownloadProgress,
} from '@/services/appUpdate';
import { hapticSelection, hapticMedium, hapticLight, hapticSuccess } from '@/services/haptics';
import { registerBackHandler } from '@/services/backHandler';

interface UpdateModalProps {
  updateInfo: AppUpdateInfo;
  onLater: () => void;
}

export default function UpdateModal({ updateInfo, onLater }: UpdateModalProps) {
  const [phase, setPhase] = useState<'idle' | 'downloading' | 'needs_permission' | 'launched' | 'error'>('idle');
  const [progress, setProgress] = useState<UpdateDownloadProgress>({ percent: 0, downloadedBytes: 0, totalBytes: 0 });
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [cachedFileName, setCachedFileName] = useState<string | null>(null);

  useEffect(() => {
    return registerBackHandler(() => {
      if (phase === 'downloading') return true;
      onLater();
      return true;
    }, 240);
  }, [onLater, phase]);

  const sections = updateInfo.releaseSections?.length
    ? updateInfo.releaseSections
    : [
        {
          heading: "What's New",
          items: [
            updateInfo.notes || 'Performance enhancements, smoother playback reliability, and refinements across VEENA.',
          ],
        },
      ];

  const formattedDate = updateInfo.publishedAt
    ? new Date(updateInfo.publishedAt).toLocaleDateString(undefined, {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      })
    : '';

  const handleUpdateNow = async () => {
    hapticMedium();
    if (phase === 'needs_permission' && cachedFileName) {
      const res = await installCachedAppUpdate(cachedFileName);
      if (res.stage === 'installer_launched') {
        hapticSuccess();
        setPhase('launched');
        setStatusMessage('Opening Android package installer…');
      } else if (res.stage === 'needs_permission') {
        setStatusMessage(res.message || 'Enable Install unknown apps in Settings, then tap Install Update.');
      } else {
        setPhase('error');
        setStatusMessage(res.message || 'Please tap Retry to download again.');
      }
      return;
    }

    setPhase('downloading');
    setProgress({ percent: 0, downloadedBytes: 0, totalBytes: updateInfo.sizeBytes || 0 });
    setStatusMessage(null);

    const outcome = await downloadAndInstallAppUpdate(updateInfo, (p) => {
      setProgress(p);
    });

    if (outcome.stage === 'installer_launched') {
      hapticSuccess();
      setPhase('launched');
      setStatusMessage('Package verified · Opening Android installer…');
    } else if (outcome.stage === 'needs_permission') {
      hapticLight();
      setCachedFileName(outcome.fileName || updateInfo.assetName);
      setPhase('needs_permission');
      setStatusMessage(
        outcome.message || 'Allow "Install unknown apps" for VEENA once, then tap Install Update.'
      );
    } else if (outcome.stage === 'opened_browser') {
      onLater();
    } else {
      setPhase('error');
      setStatusMessage(outcome.message || 'Download interrupted. Try again or download in browser.');
    }
  };

  const sizeLabel = formatBytesCompact(updateInfo.sizeBytes);
  const downloadedMb = progress.downloadedBytes > 0 ? formatBytesCompact(progress.downloadedBytes) : '';
  const totalMb = formatBytesCompact(progress.totalBytes || updateInfo.sizeBytes);

  return (
    <div
      className="fixed inset-0 z-[240] bg-black/75 backdrop-blur-md flex items-end sm:items-center justify-center p-0 sm:p-4 veena-fade-in"
      role="dialog"
      aria-modal="true"
      aria-labelledby="veena-update-title"
      onClick={() => {
        if (phase !== 'downloading') {
          hapticSelection();
          onLater();
        }
      }}
    >
      <div
        className="w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl veena-liquid-sheet border border-white/15 overflow-hidden shadow-[0_24px_80px_rgba(0,0,0,0.85)] max-h-[86dvh] flex flex-col"
        style={{ paddingBottom: 'max(1rem, env(safe-area-inset-bottom, 16px))' }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="relative px-5 pt-5 pb-4 border-b border-white/[0.08] flex items-start justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-[#FA2D48]/30 to-[#D4AF37]/20 border border-[#FA2D48]/40 flex items-center justify-center flex-shrink-0 shadow-[0_0_24px_rgba(250,45,72,0.25)]">
              <Sparkles size={20} className="text-[#FA2D48]" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 id="veena-update-title" className="text-base sm:text-lg font-extrabold text-white tracking-tight">
                  Update Available
                </h2>
                <span className="px-2 py-0.5 rounded-full bg-[#FA2D48]/20 border border-[#FA2D48]/45 text-[#FA2D48] text-[10px] font-bold tracking-wide">
                  v{updateInfo.latestVersion}
                </span>
              </div>
              <p className="text-white/50 text-[11px] mt-0.5 truncate">
                Current v{updateInfo.currentVersion}
                {sizeLabel ? ` · ${sizeLabel}` : ''}
                {formattedDate ? ` · ${formattedDate}` : ''}
              </p>
            </div>
          </div>

          {phase !== 'downloading' && (
            <button
              onClick={() => {
                hapticSelection();
                onLater();
              }}
              className="w-8 h-8 rounded-full bg-white/[0.08] hover:bg-white/[0.15] flex items-center justify-center text-white/65 hover:text-white transition-colors flex-shrink-0"
              aria-label="Close update prompt"
            >
              <X size={15} />
            </button>
          )}
        </div>

        {/* Scrollable Patch Notes */}
        <div className="px-5 py-4 overflow-y-auto space-y-4 flex-1">
          {sections.map((sec, sIdx) => (
            <div key={sIdx} className="space-y-2">
              <h3 className="text-[11px] font-bold uppercase tracking-widest text-[#FA2D48]/90">
                {sec.heading}
              </h3>
              <ul className="space-y-2">
                {sec.items.map((item, iIdx) => (
                  <li key={iIdx} className="flex items-start gap-2.5 text-xs text-white/85 leading-relaxed">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#FA2D48] mt-1.5 flex-shrink-0" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>
          ))}

          {/* Verified Signature reassurance */}
          <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-white/[0.04] border border-white/[0.08]">
            <ShieldCheck size={14} className="text-emerald-400 flex-shrink-0" />
            <p className="text-[11px] text-white/60 leading-snug">
              Signed release — updates in place without touching your music library, playlists, or EQ presets.
            </p>
          </div>

          {/* Live Download Progress */}
          {phase === 'downloading' && (
            <div className="space-y-2 rounded-2xl bg-white/[0.05] border border-white/10 p-3">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-white">Downloading VEENA v{updateInfo.latestVersion}…</span>
                <span className="font-mono text-[#FA2D48] font-bold">{progress.percent}%</span>
              </div>
              <div className="w-full h-2 rounded-full bg-white/10 overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-[#D4AF37] to-[#FA2D48] transition-all duration-150"
                  style={{ width: `${Math.max(4, progress.percent)}%` }}
                />
              </div>
              {(downloadedMb || totalMb) && (
                <p className="text-[10px] font-mono text-white/45 text-right">
                  {downloadedMb || '0 KB'}{totalMb ? ` / ${totalMb}` : ''}
                </p>
              )}
            </div>
          )}

          {/* Status / Permission / Error Feedback */}
          {statusMessage && (
            <div
              className={`flex items-start gap-2 rounded-xl p-3 border text-xs leading-relaxed ${
                phase === 'error'
                  ? 'bg-red-500/10 border-red-500/30 text-red-200'
                  : phase === 'launched'
                    ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-200'
                    : 'bg-amber-500/10 border-amber-500/30 text-amber-100'
              }`}
            >
              {phase === 'error' ? (
                <AlertCircle size={15} className="flex-shrink-0 mt-0.5 text-red-400" />
              ) : (
                <CheckCircle2 size={15} className="flex-shrink-0 mt-0.5 text-emerald-400" />
              )}
              <div className="space-y-1.5 flex-1">
                <p>{statusMessage}</p>
                {phase === 'error' && (
                  <a
                    href={updateInfo.downloadUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-white underline underline-offset-2"
                  >
                    <span>Download in browser instead</span>
                    <ExternalLink size={11} />
                  </a>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Footer Actions: Update Now & Later */}
        <div className="px-5 pt-3 border-t border-white/[0.08] flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => {
              hapticSelection();
              onLater();
            }}
            disabled={phase === 'downloading'}
            className="flex-1 py-2.5 px-4 rounded-xl bg-white/[0.08] hover:bg-white/[0.14] border border-white/15 text-xs font-semibold text-white/85 disabled:opacity-40 active:scale-[0.98] transition-all"
          >
            Later
          </button>

          <button
            type="button"
            onClick={handleUpdateNow}
            disabled={phase === 'downloading'}
            className="flex-[1.5] py-2.5 px-4 rounded-xl bg-[#FA2D48] hover:bg-[#ff3b53] text-xs font-bold text-white shadow-[0_8px_24px_rgba(250,45,72,0.35)] disabled:opacity-60 active:scale-[0.98] transition-all flex items-center justify-center gap-1.5"
          >
            <Download size={14} />
            <span>
              {phase === 'downloading'
                ? `Downloading (${progress.percent}%)`
                : phase === 'needs_permission'
                  ? 'Install Update'
                  : phase === 'error'
                    ? 'Retry Update'
                    : 'Update Now'}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
