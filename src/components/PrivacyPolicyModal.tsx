import React from 'react';
import { ShieldCheck, X, FileText, Lock, HardDrive, Cpu, Mail } from 'lucide-react';
import { hapticLight } from '@/services/haptics';

interface PrivacyPolicyModalProps {
  onClose: () => void;
}

export default function PrivacyPolicyModal({ onClose }: PrivacyPolicyModalProps) {
  return (
    <div
      className="fixed inset-0 z-[230] flex items-center justify-center p-3 sm:p-4 bg-black/85 backdrop-blur-md animate-in fade-in duration-200"
      role="dialog"
      aria-modal="true"
      aria-label="Privacy and Legal Policy"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="relative z-10 w-full max-w-lg rounded-3xl bg-[#0B0B0E]/95 backdrop-blur-3xl border border-white/20 shadow-[0_24px_80px_rgba(0,0,0,0.95),inset_0_1px_1.5px_rgba(255,255,255,0.3)] flex flex-col max-h-[85vh] overflow-hidden"
      >
        {/* Specular top rim highlight */}
        <div className="absolute top-0 left-8 right-8 h-[1px] bg-gradient-to-r from-transparent via-white/30 to-transparent pointer-events-none" />

        {/* ── HEADER ────────────────────────────────────────────────── */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-white/[0.08] flex-shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-full bg-[#FA2D48]/15 border border-[#FA2D48]/30 flex items-center justify-center text-[#FA2D48] shadow-[0_0_16px_rgba(250,45,72,0.35)]">
              <ShieldCheck size={16} />
            </div>
            <div>
              <h2 className="text-white font-bold text-sm tracking-wide">Privacy & Legal Policy</h2>
              <p className="text-white/40 text-[11px]">Horizon Flare India Official Notice</p>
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
        <div className="p-5 space-y-4 overflow-y-auto scrollbar-none text-xs text-white/75 leading-relaxed">
          {/* Official Property & Copyright Banner */}
          <div className="p-3.5 rounded-2xl bg-gradient-to-b from-white/[0.08] to-white/[0.02] border border-white/15 shadow-sm space-y-1.5">
            <div className="flex items-center gap-1.5 text-white font-semibold text-xs">
              <span>Proprietary Software Declaration</span>
            </div>
            <p className="text-white/80 text-[11px] leading-normal">
              <strong className="text-white">VEENA Music</strong> is the exclusive proprietary software and intellectual property of <strong className="text-white">Horizon Flare India</strong>. All rights reserved worldwide under Indian and international copyright conventions.
            </p>
            <p className="text-[10px] text-white/40 font-mono pt-1">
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
              VEENA operates with privacy by design. We do not track you, show ads, deploy analytics beacons, or sell your data. Listening history, liked tracks, playlists, and audio EQ presets are stored purely on your personal device.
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
              Downloaded tracks and cached artwork are saved within your operating system's isolated sandboxed storage (IndexedDB / App sandbox). Data remains under your control and is completely purged when clearing app storage or deleting songs.
            </p>
          </div>

          {/* Section 4: Third-Party Content & Streams */}
          <div className="space-y-1">
            <div className="flex items-center gap-1.5 text-white/90 font-semibold text-xs">
              <FileText size={12} className="text-purple-400" />
              <span>4. Third-Party Music & Metadata</span>
            </div>
            <p className="text-white/60 text-[11px] pl-4">
              Audio streams and artist metadata are retrieved from decentralized streaming proxies and open music indexes. All album artwork and sound recordings remain the copyrighted property of their respective creators and record labels.
            </p>
          </div>

          {/* Section 5: Legal Contact */}
          <div className="space-y-1">
            <div className="flex items-center gap-1.5 text-white/90 font-semibold text-xs">
              <Mail size={12} className="text-[#FA2D48]" />
              <span>5. Legal Jurisdiction & Contact</span>
            </div>
            <p className="text-white/60 text-[11px] pl-4">
              This application is governed by the laws of India. For legal inquiries, licensing, or DMCA compliance notices, please contact Horizon Flare India at <span className="text-[#FA2D48] font-medium">support@horizonflare.in</span>.
            </p>
          </div>
        </div>

        {/* ── FOOTER ────────────────────────────────────────────────── */}
        <div className="px-5 py-3 border-t border-white/[0.08] flex items-center justify-end bg-black/40 flex-shrink-0">
          <button
            onClick={() => {
              hapticLight();
              onClose();
            }}
            className="px-4 py-1.5 rounded-full bg-white/[0.1] hover:bg-white/[0.18] border border-white/20 text-xs font-semibold text-white active:scale-95 transition-all"
          >
            Close & Acknowledge
          </button>
        </div>
      </div>
    </div>
  );
}
