import React, { useState, useEffect } from 'react';
import { Play, RefreshCw, Sliders, Award, Compass, Music } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { PersonaVector, Track, SmartPlaylistType } from '@/types/music';
import { computePersona, generateSmartPlaylist, PERSONA_DIMENSIONS } from '@/services/tasteEngine';
import { getHistory } from '@/services/offlineStorage';

interface PersonaRadarProps {
  onPlayTracks: (tracks: Track[], title: string) => void;
  className?: string;
}

export default function PersonaRadar({ onPlayTracks, className }: PersonaRadarProps) {
  const [persona, setPersona] = useState<PersonaVector | null>(null);
  const [loading, setLoading] = useState(true);
  const [activeMood, setActiveMood] = useState({ energy: 65, acousticness: 40, tempo: 70, danceability: 80 });
  const [generatingMood, setGeneratingMood] = useState(false);

  const loadData = async () => {
    setLoading(true);
    try {
      const history = await getHistory(100);
      const computed = computePersona(history);
      setPersona(computed);
    } catch (e) {
      console.error(e);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const handlePlaySmartPlaylist = async (type: SmartPlaylistType) => {
    const history = await getHistory(100);
    // Dummy pool if history is empty
    const dummyPool: Track[] = [
      { id: 'smart_1', title: 'Solar Flares', artist: 'Veena Collective', album: 'Cosmic Strings', duration: 245, artworkUrl: 'https://images.unsplash.com/photo-1511671782779-c97d3d27a1d4?w=500&fit=crop&q=80', source: 'local', isLossless: true },
      { id: 'smart_2', title: 'Nebula Breeze', artist: 'Aether Beats', album: 'Starlight', duration: 198, artworkUrl: 'https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=500&fit=crop&q=80', source: 'local', isLossless: true },
      { id: 'smart_3', title: 'Midnight Rain', artist: 'Lo-Fi Dreamer', album: 'Echoes', duration: 210, artworkUrl: 'https://images.unsplash.com/photo-1470225620780-dba8ba36b745?w=500&fit=crop&q=80', source: 'local', isLossless: true },
      { id: 'smart_4', title: 'Acoustic Soul', artist: 'Strings & Wood', album: 'Raw Sessions', duration: 280, artworkUrl: 'https://images.unsplash.com/photo-1465847899084-d164df4dedc6?w=500&fit=crop&q=80', source: 'local', isLossless: true },
    ];
    const playlist = generateSmartPlaylist(type, history, dummyPool);
    onPlayTracks(playlist.tracks, playlist.title);
  };

  const handleGenerateMoodStation = () => {
    setGeneratingMood(true);
    setTimeout(() => {
      const moodTracks: Track[] = [
        { id: 'mood_1', title: `Custom Flow (${activeMood.energy}% Energy)`, artist: 'VEENA AI Synthesizer', album: 'Adaptive Station', duration: 230, artworkUrl: 'https://images.unsplash.com/photo-1511379938547-c1f69419868d?w=500&fit=crop&q=80', source: 'local', isLossless: true },
        { id: 'mood_2', title: 'Harmonic Convergence', artist: 'Ambient Field', album: 'Adaptive Station', duration: 310, artworkUrl: 'https://images.unsplash.com/photo-1507838153414-b4b713384a76?w=500&fit=crop&q=80', source: 'local', isLossless: true },
      ];
      onPlayTracks(moodTracks, 'Adaptive Mood Station');
      setGeneratingMood(false);
    }, 600);
  };

  // SVG Radar Polygon Calculation
  const renderRadarPolygon = (vector: PersonaVector) => {
    const size = 220;
    const center = size / 2;
    const radius = size * 0.38;
    const points: string[] = [];

    PERSONA_DIMENSIONS.forEach((dim, idx) => {
      const angle = (idx / PERSONA_DIMENSIONS.length) * Math.PI * 2 - Math.PI / 2;
      const val = (vector[dim.key] as number) / 100;
      const r = radius * (0.2 + val * 0.8);
      const x = center + r * Math.cos(angle);
      const y = center + r * Math.sin(angle);
      points.push(`${x},${y}`);
    });

    const polygonPoints = points.join(' ');

    return (
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="overflow-visible">
        {/* Background concentric polygons */}
        {[0.33, 0.66, 1].map((scale, i) => {
          const bgPoints = PERSONA_DIMENSIONS.map((_, idx) => {
            const angle = (idx / PERSONA_DIMENSIONS.length) * Math.PI * 2 - Math.PI / 2;
            const r = radius * scale;
            return `${center + r * Math.cos(angle)},${center + r * Math.sin(angle)}`;
          }).join(' ');
          return (
            <polygon
              key={i}
              points={bgPoints}
              fill="none"
              stroke="rgba(255, 255, 255, 0.08)"
              strokeWidth="1"
            />
          );
        })}

        {/* Axis radial spokes */}
        {PERSONA_DIMENSIONS.map((_, idx) => {
          const angle = (idx / PERSONA_DIMENSIONS.length) * Math.PI * 2 - Math.PI / 2;
          const x = center + radius * Math.cos(angle);
          const y = center + radius * Math.sin(angle);
          return (
            <line
              key={idx}
              x1={center}
              y1={center}
              x2={x}
              y2={y}
              stroke="rgba(255, 255, 255, 0.08)"
              strokeWidth="1"
            />
          );
        })}

        {/* Data polygon with Apple Red gradient fill */}
        <defs>
          <radialGradient id="radarGlow" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#FA2D48" stopOpacity="0.4" />
            <stop offset="100%" stopColor="#FA2D48" stopOpacity="0.08" />
          </radialGradient>
        </defs>
        <polygon
          points={polygonPoints}
          fill="url(#radarGlow)"
          stroke="#FA2D48"
          strokeWidth="2"
          className="transition-all duration-700"
        />

        {/* Points & Labels */}
        {PERSONA_DIMENSIONS.map((dim, idx) => {
          const angle = (idx / PERSONA_DIMENSIONS.length) * Math.PI * 2 - Math.PI / 2;
          const val = (vector[dim.key] as number) / 100;
          const r = radius * (0.2 + val * 0.8);
          const x = center + r * Math.cos(angle);
          const y = center + r * Math.sin(angle);

          const labelR = radius + 18;
          const lx = center + labelR * Math.cos(angle);
          const ly = center + labelR * Math.sin(angle);

          return (
            <g key={idx}>
              <circle cx={x} cy={y} r="3.5" fill="#FA2D48" stroke="#fff" strokeWidth="1" />
              <text
                x={lx}
                y={ly}
                textAnchor="middle"
                dominantBaseline="central"
                fontSize="9"
                fontWeight="600"
                fill="rgba(255, 255, 255, 0.6)"
                letterSpacing="0.05em"
              >
                {dim.label}
              </text>
            </g>
          );
        })}
      </svg>
    );
  };

  const SMART_STATIONS: Array<{ type: SmartPlaylistType; title: string; desc: string; gradient: string }> = [
    { type: 'daily_discovery', title: 'Daily Discovery', desc: 'Curated taste vector mix', gradient: 'from-[#FA2D48]/15 to-transparent border-white/10' },
    { type: 'midnight_flow', title: 'Midnight Flow', desc: 'Late night lo-fi & atmospheric ambient', gradient: 'from-[#6366F1]/15 to-transparent border-white/10' },
    { type: 'high_energy', title: 'Kinetic Drive', desc: 'Fast BPM, peak momentum, groove', gradient: 'from-[#3B82F6]/15 to-transparent border-white/10' },
    { type: 'acoustic_sessions', title: 'Acoustic Master', desc: 'Studio FLAC lossless strings & voice', gradient: 'from-[#10B981]/15 to-transparent border-white/10' },
  ];

  return (
    <div className={cn('h-full overflow-y-auto px-3 sm:px-6 md:px-8 py-4 pb-[calc(8rem+env(safe-area-inset-bottom,0px))] lg:pb-28 space-y-6 max-w-[1600px] mx-auto', className)}>
      {/* Top Banner */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-full bg-[#FA2D48]/15 flex items-center justify-center ring-1 ring-[#FA2D48]/30">
            <Compass size={16} className="text-[#FA2D48]" />
          </div>
          <div>
            <h1 className="text-white font-semibold text-base">Audiophile Persona</h1>
            <p className="text-white/40 text-xs">Acoustic taste radar & dynamic stations</p>
          </div>
        </div>
        <button
          onClick={loadData}
          disabled={loading}
          className="glass-pill p-2 rounded-full text-white/50 hover:text-white transition-all active:scale-95"
          aria-label="Refresh Persona"
        >
          <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
        </button>
      </div>

      {/* Persona Archetype Card */}
      {persona && (
        <div className="glass-card rounded-2xl p-5 border border-white/10 relative overflow-hidden">
          <div className="absolute top-0 right-0 w-44 h-44 bg-gradient-to-bl from-[#FA2D48]/15 to-transparent blur-3xl pointer-events-none" />

          <div className="flex flex-col md:flex-row items-center gap-6">
            {/* Radar Diagram */}
            <div className="flex-shrink-0 flex items-center justify-center py-2">
              {renderRadarPolygon(persona)}
            </div>

            {/* Archetype Details */}
            <div className="flex-1 space-y-3 text-center md:text-left">
              <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-bold text-[#FA2D48] tracking-wider uppercase bg-[#FA2D48]/10 border border-[#FA2D48]/20">
                <Award size={12} />
                Your Sonic Archetype
              </div>
              <h2 className="text-white text-2xl font-bold tracking-tight">
                {persona.archetypeName}
              </h2>
              <p className="text-white/60 text-xs leading-relaxed max-w-md">
                {persona.archetypeDescription}
              </p>

              {/* Trait chips */}
              <div className="flex flex-wrap gap-1.5 justify-center md:justify-start pt-1">
                <span className="bg-white/10 px-2 py-0.5 rounded-full text-[10px] text-white/80">
                  Energy: {persona.energy}%
                </span>
                <span className="bg-white/10 px-2 py-0.5 rounded-full text-[10px] text-white/80">
                  Acoustics: {persona.acousticness}%
                </span>
                <span className="bg-white/10 px-2 py-0.5 rounded-full text-[10px] text-white/80">
                  Groove: {persona.danceability}%
                </span>
                <span className="bg-white/10 px-2 py-0.5 rounded-full text-[10px] text-white/80">
                  Diversity: {persona.variety}%
                </span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Dynamic Smart Playlists */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <span className="text-white/50 text-xs font-semibold tracking-wider uppercase">
            Personalized Smart Stations
          </span>
          <span className="text-white/40 text-[11px] font-medium">
            Updated Weekly
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {SMART_STATIONS.map((st) => (
            <div
              key={st.type}
              className={cn(
                'bg-white/[0.05] border border-white/10 rounded-xl p-4 flex items-center justify-between transition-all duration-300 hover:bg-white/[0.08]',
                st.gradient
              )}
            >
              <div className="space-y-1">
                <h3 className="text-white font-semibold text-sm">{st.title}</h3>
                <p className="text-white/40 text-xs">{st.desc}</p>
              </div>
              <button
                onClick={() => handlePlaySmartPlaylist(st.type)}
                className="w-9 h-9 rounded-full bg-white/10 hover:bg-[#FA2D48] hover:text-white flex items-center justify-center text-white transition-all shadow-md active:scale-95"
                aria-label={`Play ${st.title}`}
              >
                <Play size={15} fill="currentColor" className="ml-0.5" />
              </button>
            </div>
          ))}
        </div>
      </div>

      {/* Interactive Mood Sliders Engine */}
      <div className="bg-white/[0.05] rounded-2xl p-5 border border-white/10 space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Sliders size={16} className="text-[#FA2D48]" />
            <h3 className="text-white text-sm font-semibold">Mood Frequency Generator</h3>
          </div>
          <span className="text-white/30 text-[11px]">Instant Station</span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <div className="flex justify-between text-xs text-white/70">
              <span>Energy & Intensity</span>
              <span className="font-mono text-white/90">{activeMood.energy}%</span>
            </div>
            <input
              type="range"
              min="0"
              max="100"
              value={activeMood.energy}
              onChange={(e) => setActiveMood({ ...activeMood, energy: Number(e.target.value) })}
              className="w-full accent-[#FA2D48] h-1.5 bg-white/10 rounded-lg cursor-pointer"
            />
          </div>

          <div className="space-y-1.5">
            <div className="flex justify-between text-xs text-white/70">
              <span>Acoustic vs Electronic</span>
              <span className="font-mono text-white/90">{activeMood.acousticness}%</span>
            </div>
            <input
              type="range"
              min="0"
              max="100"
              value={activeMood.acousticness}
              onChange={(e) => setActiveMood({ ...activeMood, acousticness: Number(e.target.value) })}
              className="w-full accent-[#FA2D48] h-1.5 bg-white/10 rounded-lg cursor-pointer"
            />
          </div>

          <div className="space-y-1.5">
            <div className="flex justify-between text-xs text-white/70">
              <span>Tempo / BPM Speed</span>
              <span className="font-mono text-white/90">{activeMood.tempo}%</span>
            </div>
            <input
              type="range"
              min="0"
              max="100"
              value={activeMood.tempo}
              onChange={(e) => setActiveMood({ ...activeMood, tempo: Number(e.target.value) })}
              className="w-full accent-[#FA2D48] h-1.5 bg-white/10 rounded-lg cursor-pointer"
            />
          </div>

          <div className="space-y-1.5">
            <div className="flex justify-between text-xs text-white/70">
              <span>Danceability & Groove</span>
              <span className="font-mono text-white/90">{activeMood.danceability}%</span>
            </div>
            <input
              type="range"
              min="0"
              max="100"
              value={activeMood.danceability}
              onChange={(e) => setActiveMood({ ...activeMood, danceability: Number(e.target.value) })}
              className="w-full accent-[#FA2D48] h-1.5 bg-white/10 rounded-lg cursor-pointer"
            />
          </div>
        </div>

        <button
          onClick={handleGenerateMoodStation}
          disabled={generatingMood}
          className="w-full py-3 rounded-full bg-[#FA2D48] hover:bg-[#ff3b53] text-white font-semibold text-xs tracking-wider uppercase transition-all shadow-md flex items-center justify-center gap-2 active:scale-[0.99]"
        >
          {generatingMood ? (
            <RefreshCw size={14} className="animate-spin" />
          ) : (
            <Play size={14} fill="currentColor" />
          )}
          <span>Create & Play Station</span>
        </button>
      </div>
    </div>
  );
}
