import React, { useState, useEffect } from 'react';
import { X, Mail, Copy, Check, Send, LifeBuoy, Lightbulb, Bug, HelpCircle } from 'lucide-react';
import { cn } from '@/lib/utils';
import { hapticLight, hapticSelection, hapticSuccess } from '@/services/haptics';
import { registerBackHandler } from '@/services/backHandler';

interface HelpSupportModalProps {
  onClose: () => void;
  listenerId: string;
  userName: string;
  appVersion: string;
  appBuild: string;
}

const SUPPORT_EMAIL = 'support@horizonflare.in';

type HelpCategory = 'help' | 'suggestion';

const HELP_PRESETS = [
  'Playback & Audio Quality',
  'Offline Playlists & Storage',
  'Party Mode & Sync',
  'StandBy Dock & Clocks',
  'Other Question or Bug',
];

const SUGGESTION_PRESETS = [
  'New Music Source / Feature',
  'Visualizer & UI Themes',
  'EQ & Audio Effects',
  'Desktop & Keyboard Controls',
  'General Improvement',
];

export default function HelpSupportModal({
  onClose,
  listenerId,
  userName,
  appVersion,
  appBuild,
}: HelpSupportModalProps) {
  const [category, setCategory] = useState<HelpCategory>('help');
  const [selectedPreset, setSelectedPreset] = useState<string>(HELP_PRESETS[0]);
  const [message, setMessage] = useState('');
  const [includeDiagnostics, setIncludeDiagnostics] = useState(true);
  const [copiedEmail, setCopiedEmail] = useState(false);
  const [copiedMessage, setCopiedMessage] = useState(false);

  useEffect(() => {
    return registerBackHandler(() => {
      onClose();
      return true;
    }, 100);
  }, [onClose]);

  const presets = category === 'help' ? HELP_PRESETS : SUGGESTION_PRESETS;

  const copyTextToClipboard = (text: string) => {
    let copied = false;
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.left = '-9999px';
      ta.style.top = '-9999px';
      document.body.appendChild(ta);
      ta.select();
      copied = document.execCommand('copy');
      document.body.removeChild(ta);
    } catch (_) {}

    if (!copied && navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).catch(() => {});
      copied = true;
    }
    return copied;
  };

  const handleCopyEmail = () => {
    copyTextToClipboard(SUPPORT_EMAIL);
    hapticSuccess();
    setCopiedEmail(true);
    setTimeout(() => setCopiedEmail(false), 2000);
  };

  const buildEmailContent = () => {
    const subjectPrefix = category === 'help' ? '[VEENA Support Request]' : '[VEENA Feature Suggestion]';
    const subject = `${subjectPrefix} ${selectedPreset}`;

    let body = `Hello Horizon Flare Support Team,\n\n`;
    if (message.trim()) {
      body += `${message.trim()}\n\n`;
    } else {
      body += `I would like to ${category === 'help' ? 'ask for assistance regarding' : 'suggest an idea for'}: ${selectedPreset}.\n\n`;
    }

    if (includeDiagnostics) {
      body += `------------------------------------\n`;
      body += `VEENA System Diagnostics:\n`;
      body += `• App Version: ${appVersion} (${appBuild})\n`;
      body += `• Listener ID: ${listenerId}\n`;
      body += `• Profile Name: ${userName}\n`;
      body += `• Platform: ${navigator.userAgent.includes('Android') ? 'Android' : 'Desktop/Web'}\n`;
      body += `• Resolution: ${window.innerWidth}x${window.innerHeight}\n`;
      body += `------------------------------------\n`;
    }

    return { subject, body };
  };

  const handleSendEmail = () => {
    hapticSuccess();
    const { subject, body } = buildEmailContent();
    const mailtoUrl = `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
    try {
      const link = document.createElement('a');
      link.href = mailtoUrl;
      link.rel = 'noopener noreferrer';
      link.click();
    } catch (_) {
      handleCopyFormattedMessage();
    }
  };

  const handleCopyFormattedMessage = () => {
    const { subject, body } = buildEmailContent();
    const fullText = `To: ${SUPPORT_EMAIL}\nSubject: ${subject}\n\n${body}`;
    copyTextToClipboard(fullText);
    hapticSuccess();
    setCopiedMessage(true);
    setTimeout(() => setCopiedMessage(false), 2500);
  };

  return (
    <div
      className="fixed inset-0 z-[220] flex items-end landscape:items-center sm:items-center justify-center p-0 landscape:p-3 sm:p-4 select-none veena-fade-in"
      role="dialog"
      aria-modal="true"
      aria-label="Help and Suggestions"
    >
      {/* Translucent Backdrop */}
      <div
        className="absolute inset-0 bg-black/70 backdrop-blur-xl"
        onClick={() => {
          hapticLight();
          onClose();
        }}
      />

      {/* Modal Card */}
      <div
        onClick={(e) => e.stopPropagation()}
        className={cn(
          'relative z-10 w-full max-w-md landscape:max-w-xl max-h-[92vh] overflow-y-auto rounded-t-3xl landscape:rounded-3xl sm:rounded-3xl',
          'veena-liquid-sheet veena-sheet-in',
          'flex flex-col p-4 sm:p-6 space-y-4'
        )}
      >
        {/* Specular top rim */}
        <div className="absolute top-0 left-8 right-8 h-px bg-gradient-to-r from-transparent via-white/30 to-transparent pointer-events-none" />

        {/* Drag Pill */}
        <div className="flex justify-center -mt-1 sm:hidden">
          <div className="w-10 h-1 rounded-full bg-white/20" />
        </div>

        {/* Header */}
        <div className="flex items-center justify-between border-b border-white/[0.08] pb-3">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-[#FA2D48]/20 to-white/10 border border-[#FA2D48]/30 flex items-center justify-center text-[#FA2D48]">
              <HelpCircle size={16} />
            </div>
            <div>
              <h2 className="text-white font-bold text-base tracking-tight">Help & Suggestions</h2>
              <p className="text-white/40 text-[10px]">Horizon Flare Customer Support Desk</p>
            </div>
          </div>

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

        {/* Direct Email Banner */}
        <div className="p-3 rounded-2xl bg-white/[0.05] border border-white/15 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-white/[0.08] flex items-center justify-center text-white/80 flex-shrink-0">
              <Mail size={15} />
            </div>
            <div className="min-w-0">
              <p className="text-white font-semibold text-xs tracking-tight truncate">{SUPPORT_EMAIL}</p>
              <p className="text-white/40 text-[10px] truncate">Official direct email support</p>
            </div>
          </div>

          <button
            onClick={handleCopyEmail}
            className="px-2.5 py-1 rounded-full bg-white/[0.08] hover:bg-white/[0.15] border border-white/15 text-[11px] font-medium text-white/80 active:scale-95 transition-all flex items-center gap-1.5 flex-shrink-0"
            title="Copy email"
          >
            {copiedEmail ? (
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
        </div>

        {/* Mode Selector Tabs */}
        <div className="grid grid-cols-2 gap-2 p-1 rounded-2xl bg-white/[0.04] border border-white/10">
          <button
            onClick={() => {
              hapticSelection();
              setCategory('help');
              setSelectedPreset(HELP_PRESETS[0]);
            }}
            className={cn(
              'flex items-center justify-center gap-2 py-2 rounded-xl text-xs font-semibold transition-all active:scale-95',
              category === 'help'
                ? 'bg-white text-black shadow-md'
                : 'text-white/60 hover:text-white hover:bg-white/[0.04]'
            )}
          >
            <LifeBuoy size={14} />
            <span>Ask for Help</span>
          </button>

          <button
            onClick={() => {
              hapticSelection();
              setCategory('suggestion');
              setSelectedPreset(SUGGESTION_PRESETS[0]);
            }}
            className={cn(
              'flex items-center justify-center gap-2 py-2 rounded-xl text-xs font-semibold transition-all active:scale-95',
              category === 'suggestion'
                ? 'bg-[#FA2D48] text-white shadow-md shadow-[#FA2D48]/30'
                : 'text-white/60 hover:text-white hover:bg-white/[0.04]'
            )}
          >
            <Lightbulb size={14} />
            <span>Feature Suggestion</span>
          </button>
        </div>

        {/* Quick Topic Chips */}
        <div className="space-y-1.5">
          <label className="text-white/40 text-[10px] font-bold tracking-widest uppercase px-1">
            {category === 'help' ? 'Topic / Area of Concern' : 'Suggestion Category'}
          </label>
          <div className="flex flex-wrap gap-1.5">
            {presets.map((preset) => {
              const isSelected = preset === selectedPreset;
              return (
                <button
                  key={preset}
                  onClick={() => {
                    hapticSelection();
                    setSelectedPreset(preset);
                  }}
                  className={cn(
                    'px-2.5 py-1 rounded-full text-[11px] font-medium transition-all active:scale-95',
                    isSelected
                      ? 'bg-white/25 text-white border border-white/40 shadow-sm'
                      : 'bg-white/[0.05] hover:bg-white/[0.1] text-white/60 border border-white/10'
                  )}
                >
                  {preset}
                </button>
              );
            })}
          </div>
        </div>

        {/* Message Input */}
        <div className="space-y-1.5">
          <label className="text-white/40 text-[10px] font-bold tracking-widest uppercase px-1 flex items-center justify-between">
            <span>{category === 'help' ? 'Describe your issue or question' : 'Describe your suggestion'}</span>
            <span className="text-[10px] text-white/30 lowercase">optional</span>
          </label>
          <textarea
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            placeholder={
              category === 'help'
                ? 'What happened? Describe any unexpected behavior, steps to reproduce, or questions...'
                : 'Have an idea to make VEENA even better? Tell us what you would love to see...'
            }
            rows={3}
            className="w-full bg-white/[0.05] border border-white/15 focus:border-white/35 rounded-2xl p-3 text-white text-xs placeholder:text-white/30 outline-none resize-none transition-all leading-relaxed"
          />
        </div>

        {/* Include Diagnostics Toggle */}
        <div className="flex items-center justify-between p-3 rounded-2xl bg-white/[0.03] border border-white/10">
          <div className="space-y-0.5">
            <p className="text-white font-medium text-xs">Include System Diagnostics</p>
            <p className="text-white/40 text-[10px]">
              Attaches version ({appVersion}), device & ID to assist resolution
            </p>
          </div>

          <button
            onClick={() => {
              hapticSelection();
              setIncludeDiagnostics((prev) => !prev);
            }}
            className={cn(
              'veena-toggle w-10 h-5 rounded-full transition-colors relative flex items-center px-0.5',
              includeDiagnostics ? 'bg-white' : 'bg-white/20'
            )}
            role="switch"
            aria-checked={includeDiagnostics}
            aria-label="Toggle include diagnostics"
          >
            <div
              className={cn(
                'veena-toggle-travel w-4 h-4 rounded-full transition-transform',
                includeDiagnostics ? 'translate-x-5 [--veena-thumb-color:#000]' : 'translate-x-0 [--veena-thumb-color:rgba(255,255,255,0.6)]'
              )}
            ><span className="veena-toggle-thumb" /></div>
          </button>
        </div>

        {/* Action Buttons */}
        <div className="grid grid-cols-2 gap-2 pt-1">
          <button
            onClick={handleCopyFormattedMessage}
            className="flex items-center justify-center gap-2 p-3 rounded-2xl bg-white/[0.08] hover:bg-white/[0.14] border border-white/15 text-white text-xs font-semibold active:scale-95 transition-all"
          >
            {copiedMessage ? (
              <>
                <Check size={14} className="text-emerald-400" />
                <span className="text-emerald-400">Copied to Clipboard</span>
              </>
            ) : (
              <>
                <Copy size={14} />
                <span>Copy Draft</span>
              </>
            )}
          </button>

          <button
            onClick={handleSendEmail}
            className="flex items-center justify-center gap-2 p-3 rounded-2xl bg-gradient-to-r from-[#FA2D48] to-[#FF4B63] hover:brightness-110 text-white text-xs font-bold shadow-lg shadow-[#FA2D48]/30 active:scale-95 transition-all"
          >
            <Send size={14} />
            <span>Open Email App</span>
          </button>
        </div>
      </div>
    </div>
  );
}
