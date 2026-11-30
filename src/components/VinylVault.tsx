import React, { useState } from 'react';
import DiscCascadeCarousel, { type DiscCascadeItem } from '@/components/ui/disc-cascade-carousel';
import { Disc3, Play, Music, Sparkles, Award, Quote, CheckCircle2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { Track } from '@/types/music';
import { CURATED_TRACKS } from '@/services/musicApi';
import { hapticSelection, hapticMedium } from '@/services/haptics';

// Curated luxury vinyl records with real audio streams
const VAULT_RECORDS: Array<DiscCascadeItem & { tracks: Track[] }> = [
  {
    title: 'After Hours',
    src: 'https://images.unsplash.com/photo-1614613535308-eb5fbd3d2c17?w=1000&h=1000&fit=crop&q=90',
    credits: [
      { label: 'Artist', value: 'The Weeknd' },
      { label: 'Side A', value: 'Blinding Lights' },
      { label: 'Side B', value: 'Save Your Tears' },
      { label: 'Year', value: '2020' },
      { label: 'Format', value: '24-bit · 192 kHz ALAC' },
    ],
    reviews: [
      { source: 'Rolling Stone', quote: 'A modern synth-pop masterwork of cinematic despair.', stars: 5 },
      { source: 'Pitchfork', quote: 'Lush, dark, and extraordinarily resonant.', stars: 5 },
    ],
    tracks: CURATED_TRACKS.filter(t => t.artist.includes('The Weeknd') || t.album === 'After Hours').map(t => ({
      ...t,
      source: 'lossless' as const,
      quality: 'lossless' as const,
      isLossless: true,
    } as Track)),
  },
  {
    title: 'The Tortured Poets Department',
    src: 'https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=1000&h=1000&fit=crop&q=90',
    credits: [
      { label: 'Artist', value: 'Taylor Swift' },
      { label: 'Side A', value: 'Fortnight (feat. Post Malone)' },
      { label: 'Side B', value: 'Cruel Summer' },
      { label: 'Year', value: '2024' },
      { label: 'Format', value: 'Lossless 24-Bit · 192 kHz' },
    ],
    reviews: [
      { source: 'Variety', quote: 'Devastating lyricism framed in immaculate acoustic dynamics.', stars: 5 },
      { source: 'The Guardian', quote: 'Intimate poetry brought to life with pristine fidelity.', stars: 5 },
    ],
    tracks: CURATED_TRACKS.filter(t => t.artist.includes('Taylor Swift')).map(t => ({
      ...t,
      source: 'lossless' as const,
      quality: 'lossless' as const,
      isLossless: true,
    } as Track)),
  },
  {
    title: 'GNX',
    src: 'https://images.unsplash.com/photo-1508700115892-45ecd05ae2ad?w=1000&h=1000&fit=crop&q=90',
    credits: [
      { label: 'Artist', value: 'Kendrick Lamar' },
      { label: 'Side A', value: 'Not Like Us' },
      { label: 'Side B', value: 'luther' },
      { label: 'Year', value: '2024' },
      { label: 'Format', value: '24-bit · 96 kHz ALAC' },
    ],
    reviews: [
      { source: 'NME', quote: 'West Coast energy elevated to generational greatness.', stars: 5 },
      { source: 'The Needle Drop', quote: 'Unapologetic analog punch and peerless execution.', stars: 5 },
    ],
    tracks: CURATED_TRACKS.filter(t => t.artist.includes('Kendrick Lamar')).map(t => ({
      ...t,
      source: 'lossless' as const,
      quality: 'lossless' as const,
      isLossless: true,
    } as Track)),
  },
  {
    title: 'Random Access Memories',
    src: 'https://images.unsplash.com/photo-1507838153414-b4b713384a76?w=1000&h=1000&fit=crop&q=90',
    credits: [
      { label: 'Artist', value: 'Daft Punk' },
      { label: 'Side A', value: 'Get Lucky (feat. Pharrell)' },
      { label: 'Side B', value: 'Instant Crush' },
      { label: 'Year', value: '2013' },
      { label: 'Format', value: '24-bit · 192 kHz ALAC' },
    ],
    reviews: [
      { source: 'Billboard', quote: 'The gold standard of analog studio engineering.', stars: 5 },
      { source: 'Sound On Sound', quote: 'Every instrument sits in its own acoustic pocket.', stars: 5 },
    ],
    tracks: CURATED_TRACKS.filter(t => t.artist.includes('Daft Punk') || t.title.includes('Starboy')).map(t => ({
      ...t,
      source: 'lossless' as const,
      quality: 'lossless' as const,
      isLossless: true,
    } as Track)),
  },
  {
    title: 'HIT ME HARD AND SOFT',
    src: 'https://images.unsplash.com/photo-1493225457124-a3eb161ffa5f?w=1000&h=1000&fit=crop&q=90',
    credits: [
      { label: 'Artist', value: 'Billie Eilish' },
      { label: 'Side A', value: 'BIRDS OF A FEATHER' },
      { label: 'Side B', value: 'LUNCH' },
      { label: 'Year', value: '2024' },
      { label: 'Format', value: 'Lossless 24-Bit · Master' },
    ],
    reviews: [
      { source: 'Stereogum', quote: 'Intimate whispered dynamics meeting crushing sub-bass.', stars: 5 },
      { source: 'The Line of Best Fit', quote: 'A stunning modern pop triumph.', stars: 5 },
    ],
    tracks: CURATED_TRACKS.filter(t => t.artist.includes('Billie Eilish')).map(t => ({
      ...t,
      source: 'lossless' as const,
      quality: 'lossless' as const,
      isLossless: true,
    } as Track)),
  },
  {
    title: 'Future Nostalgia',
    src: 'https://images.unsplash.com/photo-1470225620780-dba8ba36b745?w=1000&h=1000&fit=crop&q=90',
    credits: [
      { label: 'Artist', value: 'Dua Lipa' },
      { label: 'Side A', value: 'Levitating' },
      { label: 'Side B', value: "Don't Start Now" },
      { label: 'Year', value: '2020' },
      { label: 'Format', value: '24-bit · 96 kHz ALAC' },
    ],
    reviews: [
      { source: 'Pitchfork', quote: 'A neon-tinted disco odyssey with irresistible groove.', stars: 5 },
      { source: 'Clash', quote: 'Pure studio euphoria rendered with surgical precision.', stars: 5 },
    ],
    tracks: CURATED_TRACKS.filter(t => t.artist.includes('Dua Lipa')).map(t => ({
      ...t,
      source: 'lossless' as const,
      quality: 'lossless' as const,
      isLossless: true,
    } as Track)),
  },
];

interface VinylVaultProps {
  onPlayAlbum: (tracks: Track[], title: string, artworkUrl: string) => void;
  className?: string;
}

export default function VinylVault({ onPlayAlbum, className }: VinylVaultProps) {
  const [selectedIndex, setSelectedIndex] = useState(0);

  const activeRecord = VAULT_RECORDS[selectedIndex] || VAULT_RECORDS[0];

  const handleSelect = (item: DiscCascadeItem, index: number) => {
    hapticMedium();
    const record = VAULT_RECORDS[index];
    if (!record) return;
    onPlayAlbum(record.tracks, record.title, record.src || '');
  };

  const handlePlayCurrent = () => {
    hapticMedium();
    onPlayAlbum(activeRecord.tracks, activeRecord.title, activeRecord.src || '');
  };

  const artistCredit = activeRecord.credits?.find(c => c.label === 'Artist')?.value || 'Artist';
  const formatCredit = activeRecord.credits?.find(c => c.label === 'Format')?.value || '24-bit ALAC';
  const sideACredit = activeRecord.credits?.find(c => c.label === 'Side A')?.value || '';
  const sideBCredit = activeRecord.credits?.find(c => c.label === 'Side B')?.value || '';
  const topReview = activeRecord.reviews?.[0];

  return (
    <div className={cn('h-full flex flex-col overflow-y-auto px-3 sm:px-6 md:px-8 py-4 sm:py-6 pb-[calc(8rem+env(safe-area-inset-bottom,0px))] lg:pb-28 space-y-6 max-w-[1600px] mx-auto w-full', className)}>
      {/* Vinyl Vault Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 rounded-3xl bg-black/40 backdrop-blur-3xl p-4 sm:p-6 border border-white/15 relative overflow-hidden flex-shrink-0 shadow-[0_12px_40px_rgba(0,0,0,0.6),inset_0_1px_1.5px_rgba(255,255,255,0.2)]">
        <div className="absolute top-0 left-6 right-6 h-[1px] bg-gradient-to-r from-transparent via-white/30 to-transparent pointer-events-none" />
        <div className="space-y-1.5 z-10">
          <div className="flex items-center gap-2">
            <span className="text-[10px] font-bold text-[#FA2D48] tracking-widest uppercase">
              VEENA Master Pressings
            </span>
            <span className="px-2 py-0.5 rounded-full text-[9px] font-bold uppercase tracking-wider bg-[#FA2D48]/15 text-[#FA2D48] border border-[#FA2D48]/30">
              Analog 3D
            </span>
          </div>
          <h1 className="text-xl sm:text-2xl md:text-3xl font-extrabold text-white tracking-tight">
            The Vinyl Vault
          </h1>
          <p className="text-white/60 text-xs md:text-sm max-w-xl leading-relaxed">
            Drag discs, inspect grooved pressing masters, and drop the needle in uncompressed Lossless fidelity.
          </p>
        </div>

        <button
          onClick={handlePlayCurrent}
          className="z-10 py-2.5 sm:py-3 px-5 sm:px-6 rounded-full bg-[#FA2D48] hover:bg-[#ff3b53] active:scale-95 text-white font-semibold text-xs tracking-wider uppercase transition-all shadow-[0_4px_20px_rgba(250,45,72,0.4)] flex items-center justify-center gap-2 flex-shrink-0"
        >
          <Play size={14} fill="currentColor" />
          <span>Play Record</span>
        </button>
      </div>

      {/* 3D Carousel Stage - Clean, No Overlapping Text On Top Of Discs */}
      <div className="relative w-full h-[320px] sm:h-[380px] md:h-[420px] rounded-3xl bg-black/30 backdrop-blur-2xl border border-white/15 overflow-hidden flex-shrink-0 shadow-[0_16px_48px_rgba(0,0,0,0.6),inset_0_1px_1.5px_rgba(255,255,255,0.15)] flex items-center justify-center">
        <DiscCascadeCarousel
          items={VAULT_RECORDS}
          height="100%"
          discSize="clamp(160px, min(42vmin, 28vw), 300px)"
          brand=""
          indexLabel=""
          defaultIndex={selectedIndex}
          loop
          autoplay={0}
          background="transparent"
          color="#FFFFFF"
          frame={false}
          hint=""
          ariaLabel="VEENA Vinyl Vault 3D Record Showcase"
          fontHref="https://fonts.googleapis.com/css2?family=Instrument+Serif:ital@0;1&family=Oswald:wght@600;700&display=swap"
          onIndexChange={(idx) => {
            hapticSelection();
            setSelectedIndex(idx);
          }}
          onSelect={handleSelect}
          details={false}
          reviews={false}
          controls={true}
          showCount={false}
          serif='"Instrument Serif", Georgia, serif'
          display='"Oswald", sans-serif'
        />
      </div>

      {/* Active Disc Details Panel - Structured and Debossed, Zero Overlapping */}
      <div className="rounded-3xl bg-black/40 backdrop-blur-3xl p-5 sm:p-6 border border-white/15 shadow-[0_12px_40px_rgba(0,0,0,0.6),inset_0_1px_1.5px_rgba(255,255,255,0.2)] space-y-4 flex-shrink-0 relative overflow-hidden">
        <div className="absolute top-0 left-6 right-6 h-[1px] bg-gradient-to-r from-transparent via-white/30 to-transparent pointer-events-none" />
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-white/[0.08] pb-4">
          <div>
            <span className="text-[10px] font-bold text-[#FA2D48] tracking-widest uppercase">
              Now Examining Pressing
            </span>
            <h2 className="text-xl sm:text-2xl font-black text-white tracking-tight mt-0.5">
              {activeRecord.title}
            </h2>
            <p className="text-sm font-semibold text-[#FA2D48]">
              {artistCredit}
            </p>
          </div>
          <div className="flex items-center gap-2 self-start sm:self-auto">
            <span className="px-3 py-1.5 rounded-full text-xs font-semibold bg-white/[0.08] text-white/90 border border-white/10 shadow-sm">
              {formatCredit}
            </span>
            <button
              onClick={handlePlayCurrent}
              className="p-2.5 rounded-full bg-[#FA2D48] text-white hover:bg-[#ff3b53] active:scale-95 transition-all shadow-md"
              aria-label={`Play ${activeRecord.title}`}
            >
              <Play size={16} fill="currentColor" className="ml-0.5" />
            </button>
          </div>
        </div>

        {/* Side A & Side B Highlights + Critic Quote */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {sideACredit && (
            <div className="p-3.5 rounded-2xl bg-white/[0.05] backdrop-blur-xl border border-white/10 shadow-[inset_0_1px_1px_rgba(255,255,255,0.1)]">
              <span className="text-[10px] font-bold text-white/40 uppercase tracking-wider block">
                Side A Primary Cut
              </span>
              <p className="text-sm font-bold text-white mt-1 truncate">
                {sideACredit}
              </p>
            </div>
          )}
          {sideBCredit && (
            <div className="p-3.5 rounded-2xl bg-white/[0.05] backdrop-blur-xl border border-white/10 shadow-[inset_0_1px_1px_rgba(255,255,255,0.1)]">
              <span className="text-[10px] font-bold text-white/40 uppercase tracking-wider block">
                Side B Featured Cut
              </span>
              <p className="text-sm font-bold text-white mt-1 truncate">
                {sideBCredit}
              </p>
            </div>
          )}
          {topReview && (
            <div className="p-3.5 rounded-2xl bg-white/[0.05] backdrop-blur-xl border border-white/10 shadow-[inset_0_1px_1px_rgba(255,255,255,0.1)]">
              <span className="text-[10px] font-bold text-white/40 uppercase tracking-wider block">
                {topReview.source} Review
              </span>
              <p className="text-xs text-white/70 italic mt-1 line-clamp-2">
                "{topReview.quote}"
              </p>
            </div>
          )}
        </div>
      </div>

      {/* Album Tracks Showcase */}
      <div className="rounded-3xl bg-black/40 backdrop-blur-3xl p-6 border border-white/15 shadow-[0_12px_40px_rgba(0,0,0,0.6),inset_0_1px_1.5px_rgba(255,255,255,0.2)] space-y-4 flex-shrink-0 relative overflow-hidden">
        <div className="absolute top-0 left-6 right-6 h-[1px] bg-gradient-to-r from-transparent via-white/30 to-transparent pointer-events-none" />
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Music size={16} className="text-[#FA2D48]" />
            <h3 className="text-white text-base font-bold tracking-tight">
              Master Tracklist: {activeRecord.title}
            </h3>
          </div>
          <span className="text-white/50 text-xs font-semibold">
            {activeRecord.tracks.length} Cuts
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
          {activeRecord.tracks.map((track, i) => (
            <div
              key={track.id}
              onClick={() => {
                hapticMedium();
                onPlayAlbum([track], track.title, track.artworkUrl);
              }}
              className="p-3 rounded-2xl bg-white/[0.04] hover:bg-white/[0.08] active:scale-[0.99] transition-all cursor-pointer flex items-center justify-between group border border-transparent hover:border-white/10 shadow-sm"
            >
              <div className="flex items-center gap-3 min-w-0">
                <span className="font-mono text-xs text-white/40 font-bold w-5">
                  0{i + 1}
                </span>
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-white group-hover:text-[#FA2D48] transition-colors truncate">
                    {track.title}
                  </p>
                  <p className="text-xs text-white/40 truncate">{track.artist}</p>
                </div>
              </div>

              <div className="flex items-center gap-3 flex-shrink-0">
                <span className="text-xs font-mono text-white/40">
                  {Math.floor(track.duration / 60)}:{(track.duration % 60).toString().padStart(2, '0')}
                </span>
                <div className="w-7 h-7 rounded-full bg-[#FA2D48] text-white flex items-center justify-center opacity-85 md:opacity-0 md:group-hover:opacity-100 transition-opacity shadow-md">
                  <Play size={12} fill="currentColor" className="ml-0.5" />
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
