import React, { useEffect } from 'react';
import { ShieldCheck, X, FileText, Lock, HardDrive, Cpu, Mail, Scale } from 'lucide-react';
import { hapticLight } from '@/services/haptics';
import { registerBackHandler } from '@/services/backHandler';

interface PrivacyPolicyModalProps {
  onClose: () => void;
}

export default function PrivacyPolicyModal({ onClose }: PrivacyPolicyModalProps) {
  useEffect(() => {
    return registerBackHandler(() => {
      onClose();
      return true;
    }, 100);
  }, [onClose]);
  return (
    <div
      className="fixed inset-0 z-[230] flex items-center justify-center p-3 sm:p-4 short-land:p-2 bg-black/85 backdrop-blur-md veena-fade-in"
      role="dialog"
      aria-modal="true"
      aria-label="Privacy Policy, Terms & Copyright Notice"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="relative z-10 w-full max-w-lg landscape:max-w-3xl md:max-w-2xl rounded-3xl veena-liquid-sheet veena-sheet-in flex flex-col max-h-[88vh] short-land:max-h-[94vh] overflow-hidden"
      >
        {/* Specular top rim highlight */}
        <div className="absolute top-0 left-8 right-8 h-[1px] bg-gradient-to-r from-transparent via-white/30 to-transparent pointer-events-none" />

        {/* ── HEADER ────────────────────────────────────────────────── */}
        <div className="flex items-center justify-between px-5 py-4 short-land:px-4 short-land:py-2.5 border-b border-white/[0.08] flex-shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 short-land:w-7 short-land:h-7 rounded-full bg-[#FA2D48]/15 border border-[#FA2D48]/30 flex items-center justify-center text-[#FA2D48] shadow-[0_0_16px_rgba(250,45,72,0.35)]">
              <ShieldCheck size={16} />
            </div>
            <div>
              <h2 className="text-white font-bold text-sm tracking-wide">Privacy, Terms & Copyright</h2>
              <p className="text-white/40 text-[11px] short-land:hidden">Horizon Flare India Official Legal Notice</p>
            </div>
          </div>

          <button
            onClick={() => {
              hapticLight();
              onClose();
            }}
            className="w-8 h-8 rounded-full bg-white/[0.08] hover:bg-white/[0.15] border border-white/10 flex items-center justify-center text-white/70 hover:text-white active:scale-90 transition-all"
            aria-label="Close"
          >
            <X size={15} />
          </button>
        </div>

        {/* ── SCROLLABLE LEGAL BODY ─────────────────────────────────── */}
        <div className="p-5 short-land:p-3.5 overflow-y-auto scrollbar-none text-xs text-white/75 leading-relaxed grid grid-cols-1 landscape:grid-cols-2 md:grid-cols-2 gap-4 short-land:gap-3">
          {/* Left Column */}
          <div className="space-y-4 short-land:space-y-2.5">
            {/* Official Property & Copyright Banner */}
            <div className="p-3.5 short-land:p-2.5 rounded-2xl bg-gradient-to-b from-white/[0.08] to-white/[0.02] border border-white/15 shadow-sm space-y-1.5">
              <div className="flex items-center gap-1.5 text-white font-semibold text-xs">
                <span>Proprietary Software Declaration</span>
              </div>
              <p className="text-white/80 text-[11px] leading-normal">
                <strong className="text-white">VEENA</strong> is the exclusive proprietary software and intellectual property of <strong className="text-white">Horizon Flare India</strong>. All rights reserved worldwide under Indian and international copyright conventions.
              </p>
              <p className="text-[10px] text-white/40 font-mono pt-0.5">
                Copyright © 2026 Horizon Flare India. All Rights Reserved.
              </p>
            </div>

            {/* Section 1: Privacy by Design */}
            <div className="space-y-1">
              <div className="flex items-center gap-1.5 text-white/90 font-semibold text-xs">
                <Lock size={12} className="text-emerald-400" />
                <span>1. Zero Telemetry & Absolute Privacy</span>
              </div>
              <p className="text-white/60 text-[11px] pl-4">
                VEENA operates with privacy by design. We do not track you, serve ads, deploy analytics beacons, or sell your data. Listening history, liked tracks, playlists, and EQ presets stay strictly on your device.
              </p>
            </div>

            {/* Section 2: Flare Acoustic Engine */}
            <div className="space-y-1">
              <div className="flex items-center gap-1.5 text-white/90 font-semibold text-xs">
                <Cpu size={12} className="text-sky-400" />
                <span>2. Flare Acoustic Engine™ DSP</span>
              </div>
              <p className="text-white/60 text-[11px] pl-4">
                Sound enhancement algorithms, frequency equalization, and stereo widening filters run entirely locally using device hardware decoders and Web Audio DSP. No microphone or audio capture is ever performed.
              </p>
            </div>

            {/* Section 3: Offline Storage & Cache */}
            <div className="space-y-1">
              <div className="flex items-center gap-1.5 text-white/90 font-semibold text-xs">
                <HardDrive size={12} className="text-amber-400" />
                <span>3. Offline Playlists & Sandboxed Cache</span>
              </div>
              <p className="text-white/60 text-[11px] pl-4">
                Cached playback assets and playlists reside strictly within your OS-isolated sandbox (IndexedDB / App sandbox) under your sole control and are erased whenever you clear app data.
              </p>
            </div>
          </div>

          {/* Right Column */}
          <div className="space-y-4 short-land:space-y-2.5">
            {/* Section 4: Content Ownership & Non-Hosting Disclaimer */}
            <div className="space-y-1">
              <div className="flex items-center gap-1.5 text-white/90 font-semibold text-xs">
                <FileText size={12} className="text-purple-400" />
                <span>4. Zero Content Hosting & Ownership Disclaimer</span>
              </div>
              <p className="text-white/65 text-[11px] pl-4">
                VEENA does not host, store, upload, distribute, modify, or claim ownership over any music, albums, artwork, or media accessed through the application. It functions solely as a client playback interface bridging publicly available sources for <strong className="text-white/90">personal, non-commercial use only</strong>. Every recording and composition remains the exclusive property of its respective creators and copyright holders.
              </p>
            </div>

            {/* Section 5: User Legal Responsibility */}
            <div className="space-y-1">
              <div className="flex items-center gap-1.5 text-white/90 font-semibold text-xs">
                <Scale size={12} className="text-amber-300" />
                <span>5. Terms of Use & User Responsibility</span>
              </div>
              <p className="text-white/65 text-[11px] pl-4">
                By accessing or using VEENA, you expressly acknowledge and agree that full responsibility for copyright compliance rests exclusively with you as the end user. You are solely accountable for ensuring that your access to and playback of any media complies with all applicable local, national, and international laws and regulations.
              </p>
            </div>

            {/* Section 6: Legal Contact */}
            <div className="space-y-1">
              <div className="flex items-center gap-1.5 text-white/90 font-semibold text-xs">
                <Mail size={12} className="text-[#FA2D48]" />
                <span>6. Legal Jurisdiction & Takedown Contact</span>
              </div>
              <p className="text-white/60 text-[11px] pl-4">
                Governed by the laws of India. For legal inquiries, licensing, or DMCA notices, contact Horizon Flare India at <span className="text-[#FA2D48] font-medium">support@horizonflare.in</span>.
              </p>
            </div>
          </div>
        </div>

        {/* ── FOOTER ────────────────────────────────────────────────── */}
        <div className="px-5 py-3 short-land:px-4 short-land:py-2 border-t border-white/[0.08] flex items-center justify-end bg-black/40 flex-shrink-0">
          <button
            onClick={() => {
              hapticLight();
              onClose();
            }}
            className="px-4 py-1.5 rounded-full bg-white/[0.1] hover:bg-white/[0.18] border border-white/20 text-xs font-semibold text-white active:scale-95 transition-all"
          >
            Acknowledge & Close
          </button>
        </div>
      </div>
    </div>
  );
}
