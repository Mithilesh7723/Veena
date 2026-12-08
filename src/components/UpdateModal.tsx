import React, { useState, useEffect } from 'react';
import { X } from 'lucide-react';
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

/** Split "Feature Name: summary details" cleanly for crisp two-tier typography. */
function splitChangelogEntry(raw: string): { title?: string; body: string } {
  const colonIdx = raw.indexOf(':');
  if (colonIdx > 2 && colonIdx <= 44) {
    const title = raw.slice(0, colonIdx).trim();
    const body = raw.slice(colonIdx + 1).trim();
    if (title && body) return { title, body };
  }
  return { body: raw };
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
            updateInfo.notes || 'Audio fidelity enhancements, smoother playback reliability, and refinements across VEENA.',
          ],
        },
      ];

  const formattedDate = updateInfo.publishedAt
    ? new Date(updateInfo.publishedAt).toLocaleDateString(undefined, {
        month: 'short',
        day: 'numeric',
      })
    : '';

  const handleUpdateNow = async () => {
    hapticMedium();
    if (phase === 'needs_permission' && cachedFileName) {
      const res = await installCachedAppUpdate(cachedFileName);
      if (res.stage === 'installer_launched') {
        hapticSuccess();
        setPhase('launched');
        setStatusMessage('Opening Android installer…');
      } else if (res.stage === 'needs_permission') {
        setStatusMessage(res.message || 'Enable Install unknown apps in Settings, then tap Install Update.');
      } else {
        setPhase('error');
        setStatusMessage(res.message || 'Please tap Retry Update to download again.');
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
      setStatusMessage('Signature verified · Opening Android installer…');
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
      setStatusMessage(outcome.message || 'Download interrupted. Try again or download directly.');
    }
  };

  const sizeLabel = formatBytesCompact(updateInfo.sizeBytes);
  const downloadedMb = progress.downloadedBytes > 0 ? formatBytesCompact(progress.downloadedBytes) : '';
  const totalMb = formatBytesCompact(progress.totalBytes || updateInfo.sizeBytes);

  return (
    <div
      className="fixed inset-0 z-[240] bg-black/65 backdrop-blur-md flex items-center justify-center p-5 sm:p-6 veena-fade-in"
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
        className="w-full max-w-[356px] rounded-[24px] bg-[#0B0B0D]/95 border border-white/[0.11] shadow-[0_32px_90px_rgba(0,0,0,0.92)] max-h-[68dvh] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Subtle Champagne Top Hairline */}
        <div className="h-[1px] w-full bg-gradient-to-r from-transparent via-[#D4AF37]/45 to-transparent" />

        {/* Luxury VEENA Header */}
        <div className="px-5 pt-4 pb-3.5 border-b border-white/[0.06] flex items-start justify-between">
          <div className="flex items-center min-w-0 pr-2">
            <img
              src="/veena-v-icon.png"
              alt="VEENA"
              className="w-11 h-11 rounded-[12px] object-cover border border-[#D4AF37]/30 flex-shrink-0 mr-3.5 shadow-[0_6px_18px_rgba(0,0,0,0.65)]"
            />
            <div className="min-w-0">
              <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-[#D4AF37]/85">
                VEENA · Release
              </p>
              <h2
                id="veena-update-title"
                className="text-[17px] font-semibold text-white tracking-tight leading-snug"
              >
                Version {updateInfo.latestVersion}
              </h2>
              <p className="text-[11px] text-white/45 tabular-nums truncate mt-0.5">
                v{updateInfo.currentVersion} → v{updateInfo.latestVersion}
                {sizeLabel ? ` · ${sizeLabel}` : ''}
                {formattedDate ? ` · ${formattedDate}` : ''}
              </p>
            </div>
          </div>

          {phase !== 'downloading' && (
            <button
              type="button"
              onClick={() => {
                hapticSelection();
                onLater();
              }}
              className="w-7 h-7 flex items-center justify-center text-white/35 hover:text-white/80 transition-colors flex-shrink-0 -mr-1 -mt-0.5"
              aria-label="Close update prompt"
            >
              <X size={16} />
            </button>
          )}
        </div>

        {/* Scrollable Editorial Highlights */}
        <div className="px-5 py-4 overflow-y-auto space-y-4 flex-1">
          {sections.map((sec, sIdx) => (
            <div key={sIdx} className="space-y-2.5">
              <h3 className="text-[10px] font-semibold uppercase tracking-[0.16em] text-[#D4AF37]/70">
                {sec.heading}
              </h3>
              <div className="space-y-2.5">
                {sec.items.map((item, iIdx) => {
                  const parsed = splitChangelogEntry(item);
                  return (
                    <div
                      key={iIdx}
                      className="rounded-xl bg-white/[0.03] border border-white/[0.06] px-3.5 py-2.5"
                    >
                      {parsed.title ? (
                        <>
                          <p className="text-[12.5px] font-semibold text-white/95 tracking-tight leading-snug">
                            {parsed.title}
                          </p>
                          <p className="text-[11.5px] text-white/60 leading-[1.45] mt-0.5">
                            {parsed.body}
                          </p>
                        </>
                      ) : (
                        <p className="text-[12px] text-white/80 leading-[1.5]">
                          {parsed.body}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          ))}

          {/* Live Download Progress */}
          {phase === 'downloading' && (
            <div className="pt-1 space-y-2">
              <div className="flex items-center justify-between text-[11px] tabular-nums">
                <span className="text-white/75 font-medium">Downloading v{updateInfo.latestVersion}</span>
                <span className="text-[#E6C76A] font-mono">
                  {progress.percent}%
                  {(downloadedMb || totalMb) ? ` · ${downloadedMb || '0 KB'}${totalMb ? ` / ${totalMb}` : ''}` : ''}
                </span>
              </div>
              <div className="w-full h-[3px] rounded-full bg-white/10 overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-[#D4AF37] to-[#F5F2EB] transition-all duration-150"
                  style={{ width: `${Math.max(4, progress.percent)}%` }}
                />
              </div>
            </div>
          )}

          {/* Status / Permission / Error Feedback */}
          {statusMessage && (
            <div
              className={`pt-2 border-t border-white/[0.06] text-[11.5px] leading-relaxed ${
                phase === 'error'
                  ? 'text-red-300/90'
                  : phase === 'launched'
                    ? 'text-white/85'
                    : 'text-[#E6C76A]/90'
              }`}
            >
              <p>{statusMessage}</p>
              {phase === 'error' && (
                <a
                  href={updateInfo.downloadUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-block mt-1.5 text-[11px] font-medium text-white/80 underline underline-offset-4 hover:text-white"
                >
                  Download in browser instead
                </a>
              )}
            </div>
          )}

          <p className="text-[10.5px] text-white/35 pt-0.5">
            Signed release · Keeps your library & playlists intact
          </p>
        </div>

        {/* Floating Footer Actions */}
        <div className="px-5 pb-4 pt-3 border-t border-white/[0.06] flex items-center space-x-2.5 bg-white/[0.015]">
          <button
            type="button"
            onClick={() => {
              hapticSelection();
              onLater();
            }}
            disabled={phase === 'downloading'}
            className="flex-1 h-10 rounded-[14px] text-xs font-medium text-white/60 hover:text-white hover:bg-white/[0.06] disabled:opacity-35 active:scale-[0.98] transition-all"
          >
            Later
          </button>

          <button
            type="button"
            onClick={handleUpdateNow}
            disabled={phase === 'downloading'}
            className="flex-[1.45] h-10 rounded-[14px] bg-[#F5F2EB] hover:bg-white text-[#0A0A0C] text-xs font-semibold tracking-wide disabled:opacity-55 active:scale-[0.98] transition-all"
          >
            {phase === 'downloading'
              ? `Downloading ${progress.percent}%`
              : phase === 'needs_permission'
                ? 'Install Update'
                : phase === 'error'
                  ? 'Retry Update'
                  : 'Update Now'}
          </button>
        </div>
      </div>
    </div>
  );
}
