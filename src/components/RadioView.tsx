import React, { useEffect, useState } from 'react';
import { Radio, Play, Music, Volume2, RadioReceiver, Sparkles } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { Track } from '@/types/music';
import { LIVE_RADIO_STATIONS, fetchRadioStations, type RadioStation } from '@/services/musicApi';
import { hapticMedium, hapticLight } from '@/services/haptics';
import { CachedImage } from './ui/CachedImage';
import MusicalWaves from './ui/MusicalWaves';

interface RadioViewProps {
  onPlayTrack: (track: Track) => void;
  isPlaying?: boolean;
  currentTrack?: Track | null;
}

export default function RadioView({
  onPlayTrack,
  isPlaying,
  currentTrack,
}: RadioViewProps) {
  const [stations, setStations] = useState<RadioStation[]>(LIVE_RADIO_STATIONS);

  useEffect(() => {
    fetchRadioStations().then(data => {
      if (data && data.length > 0) {
        setStations(data);
      }
    });
  }, []);

  const handlePlayStation = (station: RadioStation) => {
    hapticMedium();
    const track: Track = {
      id: station.id,
      title: station.name,
      artist: station.description,
      album: 'Veena Global Radio · Live',
      duration: 0,
      artworkUrl: station.artworkUrl,
      streamUrl: station.streamUrl,
      source: 'lossless',
      quality: 'lossless',
      isLossless: true,
    };
    onPlayTrack(track);
  };

  const featured = stations[0] || LIVE_RADIO_STATIONS[0];
  const gridStations = stations.slice(1);

  return (
    <div className="h-full overflow-y-auto px-3 sm:px-6 md:px-8 pt-4 pb-[calc(8rem+env(safe-area-inset-bottom,0px))] lg:pb-28 space-y-8 sm:space-y-10 max-w-[1600px] mx-auto">
      {/* HEADER */}
      <div className="flex flex-col gap-1 pb-2 border-b border-white/[0.08]">
        <h1 className="text-2xl sm:text-3xl md:text-4xl font-extrabold tracking-tight text-white">
          Radio
        </h1>
        <p className="text-xs md:text-sm text-white/50 font-medium">
          Live global broadcasts, continuous 24/7 internet radio, and on-demand stations
        </p>
      </div>

      {/* APPLE MUSIC 1 LIVE BROADCAST HERO */}
      <div
        onClick={() => handlePlayStation(featured)}
        className="group relative rounded-3xl overflow-hidden bg-black/40 backdrop-blur-3xl border border-white/15 p-4 sm:p-6 md:p-10 cursor-pointer shadow-[0_16px_48px_rgba(0,0,0,0.6),inset_0_1px_1.5px_rgba(255,255,255,0.25)] transition-all hover:border-[#FA2D48]/40 active:scale-[0.99]"
      >
        <div className="absolute top-0 left-8 right-8 h-[1px] bg-gradient-to-r from-transparent via-white/30 to-transparent pointer-events-none" />
        <div className="relative z-10 flex flex-col md:flex-row items-start md:items-center justify-between gap-6">
          <div className="space-y-3 sm:space-y-4 max-w-xl">
            <div className="flex items-center gap-2">
              <span className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#FA2D48] text-white text-[10px] font-bold tracking-wider animate-pulse">
                <span className="w-1.5 h-1.5 rounded-full bg-white" />
                LIVE ON AIR
              </span>
              <span className="text-[10px] font-bold text-white/60 tracking-widest uppercase">
                24/7 BROADCAST
              </span>
            </div>
            <h2 className="text-2xl sm:text-3xl md:text-5xl font-extrabold text-white tracking-tight">
              {featured.name}
            </h2>
            <p className="text-xs md:text-sm text-white/60 leading-relaxed">
              {featured.description}
            </p>
            <div className="pt-2">
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  handlePlayStation(featured);
                }}
                className="flex items-center gap-2.5 px-5 sm:px-6 py-2.5 sm:py-3 rounded-full bg-[#FA2D48] text-white font-semibold text-xs sm:text-sm shadow-xl group-hover:brightness-110 active:scale-95 transition-all"
              >
                <Play size={16} fill="currentColor" />
                <span>Listen Live</span>
              </button>
            </div>
          </div>

          <div className="relative w-32 h-32 sm:w-44 sm:h-44 md:w-56 md:h-56 rounded-2xl overflow-hidden shadow-2xl flex-shrink-0 self-center">
            <CachedImage
              src={featured.artworkUrl}
              alt={featured.name}
              className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
            />
          </div>
        </div>
      </div>

      {/* ON-DEMAND STATIONS */}
      <div className="space-y-4">
        <h2 className="text-xl md:text-2xl font-bold tracking-tight text-white">
          Featured Global Stations
        </h2>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5 gap-3 sm:gap-4">
          {gridStations.map(station => {
            const isCurrent = currentTrack?.id === station.id;
            return (
              <div
                key={station.id}
                onClick={() => handlePlayStation(station)}
                className={cn(
                  "group rounded-2xl bg-black/40 backdrop-blur-2xl border p-3.5 sm:p-4 cursor-pointer transition-all shadow-[0_8px_32px_rgba(0,0,0,0.4),inset_0_1px_1px_rgba(255,255,255,0.15)] space-y-3 active:scale-[0.98]",
                  isCurrent ? "border-[#FA2D48] shadow-[0_8px_32px_rgba(250,45,72,0.25)]" : "border-white/15 hover:border-white/30"
                )}
              >
                <div className="relative aspect-square rounded-xl overflow-hidden bg-black/40">
                  <CachedImage
                    src={station.artworkUrl}
                    alt={station.name}
                    className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                  />
                  <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                    <div className="w-12 h-12 rounded-full bg-[#FA2D48] text-white flex items-center justify-center shadow-xl">
                      <Play size={20} fill="currentColor" className="ml-0.5" />
                    </div>
                  </div>
                  {isCurrent && (
                    <div className="absolute top-2 right-2 px-2 py-0.5 rounded-full bg-[#FA2D48] text-[9px] font-bold text-white uppercase tracking-wider flex items-center gap-1.5 shadow-lg">
                      <MusicalWaves isPlaying={true} size="xs" color="white" barCount={3} />
                      PLAYING
                    </div>
                  )}
                </div>
                <div>
                  <p className="text-xs sm:text-sm font-bold text-white group-hover:text-[#FA2D48] transition-colors truncate">
                    {station.name}
                  </p>
                  <p className="text-[11px] sm:text-xs text-white/50 line-clamp-2 mt-0.5">
                    {station.description}
                  </p>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

