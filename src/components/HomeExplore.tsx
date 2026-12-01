import React, { useState, useEffect } from 'react';
import {
  Play, Pause, ChevronRight, Heart, Volume2,
  Disc3, Radio, MoreHorizontal, Flame,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import type { Track } from '@/types/music';
import { CURATED_TRACKS, CURATED_ALBUMS, APPLE_CATEGORIES } from '@/services/musicApi';
import { getDynamicTopTracks } from '@/services/recommendationEngine';
import DiscCascadeCarousel, { type DiscCascadeItem } from '@/components/ui/disc-cascade-carousel';
import { CachedImage } from './ui/CachedImage';
import MusicalWaves from '@/components/ui/MusicalWaves';

// Curated 3D Vinyl Collection for Apple Music Showcase
const VINYL_PRESENTS: Array<DiscCascadeItem & { tracks: Track[] }> = [
  {
    title: 'Midnight Neon Pop',
    src: 'https://images.unsplash.com/photo-1614613535308-eb5fbd3d2c17?w=1000&h=1000&fit=crop&q=90',
    label: '',
    fine: '',
    credits: [
      { label: 'Curator', value: 'Veena Acoustic Pop' },
      { label: 'Tracks', value: '25 Songs' },
      { label: 'Side A', value: 'Blinding Lights — The Weeknd' },
      { label: 'Side B', value: 'Save Your Tears — The Weeknd' },
    ],
    reviews: [
      { source: 'Veena', quote: 'Nocturnal synth anthems and driving electronic pop.', stars: 5 },
      { source: 'Rolling Stone', quote: 'The pulse of modern night driving.', stars: 5 },
    ],
    tracks: CURATED_TRACKS.filter(t => t.artist.includes('The Weeknd') || t.title.includes('Blinding') || t.artist.includes('Dua Lipa')).map(t => ({
      ...t,
      source: 'lossless' as const,
      quality: 'lossless' as const,
      isLossless: true,
    } as Track)),
  },
  {
    title: 'The Eras & Acoustic Poetry',
    src: 'https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=1000&h=1000&fit=crop&q=90',
    label: '',
    fine: '',
    credits: [
      { label: 'Curator', value: 'Veena Studio Hits' },
      { label: 'Tracks', value: '30 Songs' },
      { label: 'Side A', value: 'Cruel Summer — Taylor Swift' },
      { label: 'Side B', value: 'Fortnight — Taylor Swift feat. Post Malone' },
    ],
    reviews: [
      { source: 'Veena', quote: 'Intimate storytelling and career-defining pop poetry.', stars: 5 },
      { source: 'Variety', quote: 'Peerless acoustic warmth and immaculate melodies.', stars: 5 },
    ],
    tracks: CURATED_TRACKS.filter(t => t.artist.includes('Taylor Swift')).map(t => ({
      ...t,
      source: 'lossless' as const,
      quality: 'lossless' as const,
      isLossless: true,
    } as Track)),
  },
  {
    title: 'West Coast & Rap Legacy',
    src: 'https://images.unsplash.com/photo-1508700115892-45ecd05ae2ad?w=1000&h=1000&fit=crop&q=90',
    label: '',
    fine: '',
    credits: [
      { label: 'Curator', value: 'Veena Urban Beats' },
      { label: 'Tracks', value: '28 Songs' },
      { label: 'Side A', value: 'Not Like Us — Kendrick Lamar' },
      { label: 'Side B', value: 'luther — Kendrick Lamar & SZA' },
    ],
    reviews: [
      { source: 'Veena', quote: 'Unapologetic West Coast authority and heavyweight production.', stars: 5 },
      { source: 'The Needle Drop', quote: 'Generational energy and analog master punch.', stars: 5 },
    ],
    tracks: CURATED_TRACKS.filter(t => t.artist.includes('Kendrick Lamar') || t.artist.includes('SZA')).map(t => ({
      ...t,
      source: 'lossless' as const,
      quality: 'lossless' as const,
      isLossless: true,
    } as Track)),
  },
  {
    title: 'French Touch & Analog Disco',
    src: 'https://images.unsplash.com/photo-1507838153414-b4b713384a76?w=1000&h=1000&fit=crop&q=90',
    label: '',
    fine: '',
    credits: [
      { label: 'Curator', value: 'Veena Electronic' },
      { label: 'Tracks', value: '22 Songs' },
      { label: 'Side A', value: 'Get Lucky — Daft Punk feat. Pharrell' },
      { label: 'Side B', value: 'Instant Crush — Daft Punk' },
    ],
    reviews: [
      { source: 'Veena', quote: 'Pure tape saturation, vocoders, and vintage electro-funk groove.', stars: 5 },
      { source: 'Sound On Sound', quote: 'The gold standard of studio engineering.', stars: 5 },
    ],
    tracks: CURATED_TRACKS.filter(t => t.artist.includes('Daft Punk') || t.title.includes('Starboy')).map(t => ({
      ...t,
      source: 'lossless' as const,
      quality: 'lossless' as const,
      isLossless: true,
    } as Track)),
  },
  {
    title: 'Alt-Pop Shadows & Melancholy',
    src: 'https://images.unsplash.com/photo-1493225457124-a3eb161ffa5f?w=1000&h=1000&fit=crop&q=90',
    label: '',
    fine: '',
    credits: [
      { label: 'Curator', value: 'Veena Alternative' },
      { label: 'Tracks', value: '20 Songs' },
      { label: 'Side A', value: 'BIRDS OF A FEATHER — Billie Eilish' },
      { label: 'Side B', value: 'LUNCH — Billie Eilish' },
    ],
    reviews: [
      { source: 'Veena', quote: 'Whispered sub-bass, nocturnal textures, and raw vocal intimacy.', stars: 5 },
      { source: 'Stereogum', quote: 'Breathtaking sonic dynamics.', stars: 5 },
    ],
    tracks: CURATED_TRACKS.filter(t => t.artist.includes('Billie Eilish') || t.artist.includes('SZA')).map(t => ({
      ...t,
      source: 'lossless' as const,
      quality: 'lossless' as const,
      isLossless: true,
    } as Track)),
  },
  {
    title: 'Future Club & Studio Masters',
    src: 'https://images.unsplash.com/photo-1470225620780-dba8ba36b745?w=1000&h=1000&fit=crop&q=90',
    label: '',
    fine: '',
    credits: [
      { label: 'Curator', value: 'Veena Club' },
      { label: 'Tracks', value: '24 Songs' },
      { label: 'Side A', value: 'Levitating — Dua Lipa' },
      { label: 'Side B', value: "Don't Start Now — Dua Lipa" },
    ],
    reviews: [
      { source: 'Veena', quote: 'Four-on-the-floor euphoria and disco basslines in Lossless audio.', stars: 5 },
      { source: 'Clash', quote: 'Peak-time energy rendered with pristine precision.', stars: 5 },
    ],
    tracks: CURATED_TRACKS.filter(t => t.artist.includes('Dua Lipa')).map(t => ({
      ...t,
      source: 'lossless' as const,
      quality: 'lossless' as const,
      isLossless: true,
    } as Track)),
  },
];

interface HomeExploreProps {
  onPlayTrack: (track: Track) => void;
  onPlayAlbum: (tracks: Track[], title: string, artworkUrl?: string) => void;
  onAddToQueue?: (track: Track) => void;
  onAddToLiked?: (track: Track) => void;
  onNavigateTab: (tab: 'home' | 'browse' | 'library' | 'search' | 'persona' | 'vault' | 'radio') => void;
  currentTrackId?: string;
  isPlaying?: boolean;
}

export default function HomeExplore({
  onPlayTrack,
  onPlayAlbum,
  onNavigateTab,
  currentTrackId,
  isPlaying,
  onAddToQueue,
  onAddToLiked,
}: HomeExploreProps) {
  const [menuTrack, setMenuTrack] = React.useState<Track | null>(null);
  const [topTracks, setTopTracks] = React.useState<Track[]>(CURATED_TRACKS.slice(0,9).map(t=>({...t,source:'lossless' as const,quality:'lossless' as const,isLossless:true} as Track)));
  React.useEffect(() => { getDynamicTopTracks(9).then(setTopTracks); }, []);
  const [menuPos, setMenuPos] = React.useState<{x:number;y:number}>({x:0,y:0});
  const [activeHeroIdx, setActiveHeroIdx] = useState(0);
  const [activeVinylIdx, setActiveVinylIdx] = useState(0);
  const [likedIds, setLikedIds] = useState<Set<string>>(new Set());
  const [touchStartX, setTouchStartX] = useState<number | null>(null);
  const [listenerName, setListenerName] = useState(() => {
    try {
      return localStorage.getItem('veena_party_user_name') || '';
    } catch (_) {
      return '';
    }
  });

  useEffect(() => {
    const handleStorage = () => {
      try {
        const val = localStorage.getItem('veena_party_user_name');
        if (val) setListenerName(val);
      } catch (_) {}
    };
    window.addEventListener('storage', handleStorage);
    return () => window.removeEventListener('storage', handleStorage);
  }, []);

  const heroReleases = [
    {
      eyebrow: 'FEATURED ALBUM · LOSSLESS MASTER',
      title: 'After Hours',
      artist: 'The Weeknd',
      description: 'The defining modern synth-pop master. Experience the physical resonance of analog synthesizers in pristine 24-bit 192 kHz Lossless.',
      artworkUrl: 'https://images.unsplash.com/photo-1614613535308-eb5fbd3d2c17?w=1200&h=800&fit=crop&q=90',
      tracks: CURATED_TRACKS.filter(t => t.artist.includes('The Weeknd')),
    },
    {
      eyebrow: 'NEW RELEASE · APPLE DIGITAL MASTER',
      title: 'The Tortured Poets Department',
      artist: 'Taylor Swift',
      description: 'An intimate, cinematic anthology exploring poetry, heartbreak, and resilience in Dolby Atmos surround sound.',
      artworkUrl: 'https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=1200&h=800&fit=crop&q=90',
      tracks: CURATED_TRACKS.filter(t => t.artist.includes('Taylor Swift')),
    },
    {
      eyebrow: 'GLOBAL TOP 100 · CHART LEADER',
      title: 'GNX',
      artist: 'Kendrick Lamar',
      description: 'West Coast energy elevated to perfection. Punchy analog drums and razor-sharp lyricism recorded in high-resolution audio.',
      artworkUrl: 'https://images.unsplash.com/photo-1508700115892-45ecd05ae2ad?w=1200&h=800&fit=crop&q=90',
      tracks: CURATED_TRACKS.filter(t => t.artist.includes('Kendrick Lamar')),
    },
  ];

  const currentHero = heroReleases[activeHeroIdx];

  const toggleLike = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setLikedIds(prev => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  };

  const handlePlayHero = () => {
    const tracksToPlay = (currentHero.tracks.length ? currentHero.tracks : CURATED_TRACKS.slice(0, 4)).map(t => ({
      ...t,
      source: 'lossless' as const,
      quality: 'lossless' as const,
      isLossless: true,
    } as Track));
    onPlayAlbum(tracksToPlay, currentHero.title, currentHero.artworkUrl);
  };

  const handleTouchStart = (e: React.TouchEvent) => {
    setTouchStartX(e.touches[0].clientX);
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    if (touchStartX === null) return;
    const deltaX = touchStartX - e.changedTouches[0].clientX;
    if (Math.abs(deltaX) > 40) {
      if (deltaX > 0) {
        setActiveHeroIdx(prev => (prev + 1) % heroReleases.length);
      } else {
        setActiveHeroIdx(prev => (prev - 1 + heroReleases.length) % heroReleases.length);
      }
    }
    setTouchStartX(null);
  };

  return (
    <div className="h-full overflow-y-auto px-3 sm:px-6 md:px-8 pt-4 sm:pt-6 short-land:pt-2 pb-[calc(8rem+env(safe-area-inset-bottom,0px))] short-land:pb-[calc(6.5rem+env(safe-area-inset-bottom,0px))] lg:pb-28 space-y-8 sm:space-y-10 short-land:space-y-4 max-w-[1600px] mx-auto">
      {/* ========================================================= */}
      {/* HEADER WITH LARGE TITLE */}
      {/* ========================================================= */}
      <div className="flex items-center justify-between pb-1">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl sm:text-3xl md:text-4xl short-land:text-xl font-extrabold tracking-tight text-white">
              Listen Now
            </h1>
            {listenerName && (
              <span className="hidden sm:inline-block px-2.5 py-0.5 rounded-full bg-white/[0.08] border border-white/10 text-xs font-semibold text-white/70">
                For {listenerName}
              </span>
            )}
          </div>
          <p className="text-xs md:text-sm text-white/50 font-medium mt-0.5">
            {listenerName
              ? `Curated for ${listenerName} • Top picks & Veena Studio Masters`
              : 'Top picks, new releases, and personalized Veena Studio Masters'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => onNavigateTab('browse')}
            className="hidden sm:flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold text-white/80 bg-white/10 hover:bg-white/20 transition-all"
          >
            <span>Browse All</span>
            <ChevronRight size={14} />
          </button>
        </div>
      </div>

      {/* ========================================================= */}
      {/* 1. TOP EDITORIAL HERO BILLBOARD (Apple Music Signature) */}
      {/* ========================================================= */}
      <div className="relative">
        {/* Liquid Ambient Reflection */}
        <div
          className="absolute -inset-1 rounded-3xl opacity-35 blur-2xl pointer-events-none transition-all duration-700 -z-10"
          style={{
            backgroundImage: `url(${currentHero.artworkUrl})`,
            backgroundSize: 'cover',
            backgroundPosition: 'center',
            filter: 'blur(32px) saturate(180%)',
          }}
        />

        <div
          onTouchStart={handleTouchStart}
          onTouchEnd={handleTouchEnd}
          className="relative rounded-3xl overflow-hidden bg-black/40 backdrop-blur-2xl border border-white/20 shadow-[0_16px_50px_rgba(0,0,0,0.6),inset_0_1px_1.5px_rgba(255,255,255,0.3),inset_0_-1px_1px_rgba(255,255,255,0.08)] select-none"
        >
          {/* Card-wide Ambient Artwork Canvas (Enables Liquid Glass Refraction across the entire card) */}
          <div className="absolute inset-0 overflow-hidden pointer-events-none">
            <CachedImage
              src={currentHero.artworkUrl}
              alt=""
              className="w-full h-full object-cover scale-150 blur-2xl opacity-25 brightness-50 saturate-110"
            />
            <div className="absolute inset-0 bg-gradient-to-b from-black/40 via-black/65 to-black/90" />
          </div>

          {/* Specular Top Rim Light */}
          <div className="absolute top-0 left-0 right-0 h-[1px] bg-gradient-to-r from-transparent via-white/50 to-transparent pointer-events-none z-20" />

          <div className="relative flex flex-col short-land:flex-row lg:flex-row items-stretch min-h-[320px] short-land:min-h-[165px]">
            {/* Billboard Image Banner */}
            <div className="lg:w-7/12 short-land:w-1/2 relative min-h-[220px] short-land:min-h-[165px] short-land:max-h-[195px] lg:min-h-full overflow-hidden order-1 short-land:order-2 lg:order-2">
              <CachedImage
                src={currentHero.artworkUrl}
                alt={currentHero.title}
                className="w-full h-full object-cover object-center transform scale-105 transition-transform duration-700 hover:scale-100"
              />
              {/* Smooth Liquid Glass Edge Gradients */}
              <div className="absolute inset-0 bg-gradient-to-t lg:bg-gradient-to-r from-transparent via-transparent to-black/20 pointer-events-none" />
              <div className="absolute bottom-0 left-0 right-0 h-24 bg-gradient-to-t from-black/80 via-black/40 to-transparent pointer-events-none short-land:hidden lg:hidden" />
            </div>

            {/* Billboard Editorial Details (Translucent Liquid Glass - Seamless Bleed) */}
            <div className="lg:w-5/12 short-land:w-1/2 p-4 sm:p-6 md:p-8 short-land:p-3.5 flex flex-col justify-between order-2 short-land:order-1 lg:order-1 relative z-10 space-y-4 sm:space-y-6 short-land:space-y-2 bg-black/40 backdrop-blur-3xl short-land:border-r short-land:border-white/10 lg:border-r lg:border-white/10">
              <div className="space-y-2 sm:space-y-3 short-land:space-y-1">
                <div className="flex items-center gap-2">
                  <span className="text-[10px] font-bold tracking-widest text-[#FA2D48] uppercase">
                    {currentHero.eyebrow}
                  </span>
                </div>
                <h2 className="text-xl sm:text-2xl md:text-4xl short-land:text-lg font-extrabold tracking-tight text-white leading-tight">
                  {currentHero.title}
                </h2>
                <p className="text-sm sm:text-base short-land:text-xs font-semibold text-[#FA2D48]">
                  {currentHero.artist}
                </p>
                <p className="text-xs md:text-sm short-land:text-[11px] text-white/60 line-clamp-3 short-land:line-clamp-2 leading-relaxed">
                  {currentHero.description}
                </p>
              </div>

              <div className="flex items-center pt-2 short-land:pt-0">
                <button
                  onClick={handlePlayHero}
                  className="flex items-center gap-2.5 px-5 sm:px-6 short-land:px-4 py-2.5 sm:py-3 short-land:py-1.5 rounded-full bg-[#FA2D48] hover:bg-[#ff3b53] text-white font-semibold text-xs sm:text-sm short-land:text-xs shadow-[0_4px_20px_rgba(250,45,72,0.4)] transition-all active:scale-95"
                >
                  <Play size={16} fill="currentColor" />
                  <span>Listen Now</span>
                </button>
              </div>
            </div>
          </div>

          {/* Carousel indicators with liquid pill */}
          <div className="absolute top-4 right-4 z-20 flex gap-1.5 px-2.5 py-1.5 rounded-full bg-black/40 backdrop-blur-xl border border-white/20 shadow-md">
            {heroReleases.map((_, i) => (
              <button
                key={i}
                onClick={() => setActiveHeroIdx(i)}
                className={cn(
                  'w-2 h-2 rounded-full transition-all',
                  activeHeroIdx === i ? 'w-6 bg-[#FA2D48]' : 'bg-white/40 active:bg-white/80'
                )}
                aria-label={`Slide ${i + 1}`}
              />
            ))}
          </div>
        </div>
      </div>

      {/* ========================================================= */}
      {/* 2. 3D VINYL MASTER PRESSINGS CAROUSEL (User Integrated) */}
      {/* ========================================================= */}
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <span className="text-[10px] font-bold text-[#FA2D48] tracking-widest uppercase">
              Curated Vinyl Playlists
            </span>
            <h3 className="text-xl md:text-2xl font-bold tracking-tight text-white">
              Vinyl Playlists
            </h3>
          </div>
          <button
            onClick={() => {
              const rec = VINYL_PRESENTS[activeVinylIdx] || VINYL_PRESENTS[0];
              if (rec?.tracks?.length) {
                onPlayAlbum(rec.tracks, rec.title, rec.src);
              }
            }}
            className="flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-semibold text-white bg-[#FA2D48] hover:bg-[#ff3b53] active:scale-95 transition-all shadow-md"
          >
            <Play size={13} fill="currentColor" />
            <span>Play Playlist</span>
          </button>
        </div>

        {/* 3D Vinyl Stage */}
        <div className="relative w-full h-[420px] sm:h-[460px] short-land:h-[250px] rounded-3xl bg-black/40 backdrop-blur-3xl border border-white/15 overflow-hidden shadow-[0_20px_60px_rgba(0,0,0,0.7),inset_0_1px_1.5px_rgba(255,255,255,0.25)] flex flex-col justify-between p-4 sm:p-5 short-land:p-3">
          {/* Top specular highlight rim */}
          <div className="absolute top-0 left-8 right-8 h-[1px] bg-gradient-to-r from-transparent via-white/30 to-transparent pointer-events-none" />

          {/* Card Header Info */}
          <div className="relative z-20 flex items-center justify-between">
            <div>
              <span className="text-[10px] font-bold text-[#FA2D48] tracking-widest uppercase">
                Curated Playlist
              </span>
              <h4 className="text-base sm:text-lg font-bold text-white tracking-tight">
                {VINYL_PRESENTS[activeVinylIdx]?.title}
              </h4>
              <p className="text-xs text-white/50 font-medium">
                {VINYL_PRESENTS[activeVinylIdx]?.credits?.find(c => c.label === 'Curator')?.value} · {VINYL_PRESENTS[activeVinylIdx]?.credits?.find(c => c.label === 'Tracks')?.value || '25 Songs'} · Lossless
              </p>
            </div>
            <div className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/[0.08] backdrop-blur-xl border border-white/10 text-white/70 text-[10px] font-semibold tracking-wider uppercase whitespace-nowrap flex-shrink-0">
              <Disc3 size={11} className="text-[#FA2D48]" />
              <span>Veena Edition</span>
            </div>
          </div>

          {/* 3D Vinyl Carousel Canvas */}
          <div className="relative w-full h-[300px] short-land:h-[155px] flex items-center justify-center short-land:scale-[0.65] short-land:origin-center">
            <DiscCascadeCarousel
              items={VINYL_PRESENTS}
              height="300px"
              discSize="220px"
              brand=""
              indexLabel=""
              hint=""
              defaultIndex={activeVinylIdx}
              loop
              autoplay={0}
              background="transparent"
              color="#FFFFFF"
              frame={false}
              ariaLabel="Veena 3D Vinyl Playlists"
              fontHref="https://fonts.googleapis.com/css2?family=Instrument+Serif:ital@0;1&family=Oswald:wght@600;700&display=swap"
              onIndexChange={(idx) => setActiveVinylIdx(idx)}
              onSelect={(item, index) => {
                const rec = VINYL_PRESENTS[index];
                if (rec?.tracks?.length) {
                  onPlayAlbum(rec.tracks, rec.title, rec.src);
                }
              }}
              details={false}
              reviews={false}
              controls={true}
              showCount={false}
              serif='"Instrument Serif", Georgia, serif'
              display='"Oswald", sans-serif'
            />
          </div>

          {/* Card Footer Cue (Divider line removed) */}
          <div className="relative z-20 flex items-center justify-between pt-1 text-xs text-white/60">
            <div className="flex items-center gap-1.5 truncate max-w-full">
              <span className="font-semibold text-white truncate">
                {VINYL_PRESENTS[activeVinylIdx]?.title}
              </span>
              <span className="text-white/30">•</span>
              <span className="truncate font-normal text-white/70">
                {(() => {
                  const val = VINYL_PRESENTS[activeVinylIdx]?.credits?.find(c => c.label === 'Side A')?.value;
                  const str = Array.isArray(val) ? val.join(' • ') : (val || '');
                  return str.replace(' — ', ' • ');
                })()}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* ========================================================= */}
      {/* 3. HEAVY ROTATION / RECENTLY PLAYED ALBUMS (Apple Square) */}
      {/* ========================================================= */}
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <h3 className="text-xl md:text-2xl font-bold tracking-tight text-white">
              Heavy Rotation
            </h3>
            <ChevronRight size={18} className="text-white/40" />
          </div>
          <span className="text-xs text-white/40">Updated Daily</span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 2xl:grid-cols-8 short-land:grid-cols-5 gap-2.5 sm:gap-3.5 md:gap-4 short-land:gap-2.5">
          {CURATED_ALBUMS.map(album => (
            <div
              key={album.id}
              onClick={() => {
                const tracks = CURATED_TRACKS.filter(t => t.album === album.title || t.artist === album.artist).map(t => ({
                  ...t,
                  source: 'lossless' as const,
                  quality: 'lossless' as const,
                  isLossless: true,
                } as Track));
                onPlayAlbum(tracks.length ? tracks : CURATED_TRACKS.slice(0, 3) as Track[], album.title, album.artworkUrl);
              }}
              className="group cursor-pointer space-y-2.5"
            >
              <div className="relative aspect-square rounded-xl overflow-hidden bg-black/40 shadow-lg shadow-black/40 group-hover:shadow-2xl transition-all">
                <CachedImage
                  src={album.artworkUrl}
                  alt={album.title}
                  className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                />
                {/* Floating Play Overlay */}
                <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                  <div className="w-12 h-12 rounded-full bg-[#FA2D48] text-white flex items-center justify-center shadow-xl active:scale-90 transition-transform">
                    <Play size={20} fill="currentColor" className="ml-0.5" />
                  </div>
                </div>
              </div>
              <div className="space-y-0.5">
                <p className="text-xs sm:text-sm font-semibold text-white truncate group-hover:text-[#FA2D48] transition-colors">
                  {album.title}
                </p>
                <p className="text-[11px] sm:text-xs text-white/50 truncate">
                  {album.artist}
                </p>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* ========================================================= */}
      {/* 3. TODAY'S TOP CHARTS (Numbered Ranked List) */}
      {/* ========================================================= */}
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <h3 className="text-xl md:text-2xl font-bold tracking-tight text-white">
              Your Top Picks
            </h3>
            <ChevronRight size={18} className="text-white/40" />
          </div>
          <button
            onClick={() => {
              const all = CURATED_TRACKS.map(t => ({
                ...t,
                source: 'lossless' as const,
                quality: 'lossless' as const,
                isLossless: true,
              } as Track));
              onPlayAlbum(all, "Today's Hits Top 10");
            }}
            className="text-xs font-semibold text-[#FA2D48] hover:underline"
          >
            Play All
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-3 2xl:grid-cols-4 gap-2">
          {topTracks.map((track, idx) => {
            const isCurrent = currentTrackId === track.id;
            return (
              <div
                key={track.id}
                onClick={() => onPlayTrack({
                  ...track,
                  source: 'lossless' as const,
                  quality: 'lossless' as const,
                  isLossless: true,
                } as Track)}
                onContextMenu={(e) => { e.preventDefault(); setMenuPos({x:e.clientX,y:e.clientY}); setMenuTrack({ ...track, source: 'lossless' as const, quality: 'lossless' as const, isLossless: true } as Track); }}
                onTouchStart={() => { (window as any).__lp = setTimeout(() => setMenuTrack({ ...track, source: 'lossless' as const, quality: 'lossless' as const, isLossless: true } as Track), 500); }}
                onTouchEnd={() => { clearTimeout((window as any).__lp); }}
                onTouchMove={() => { clearTimeout((window as any).__lp); }}
                className={cn(
                  'flex items-center gap-2.5 sm:gap-3.5 p-2 sm:p-2.5 rounded-2xl transition-all cursor-pointer group active:scale-[0.98]',
                  isCurrent
                    ? 'bg-black/50 backdrop-blur-2xl border border-[#FA2D48]/35 shadow-[0_8px_32px_rgba(250,45,72,0.2),inset_0_1px_1.5px_rgba(255,255,255,0.2)]'
                    : 'bg-black/35 backdrop-blur-xl border border-white/10 hover:border-white/25 hover:bg-black/50 shadow-[0_4px_20px_rgba(0,0,0,0.3),inset_0_1px_1px_rgba(255,255,255,0.1)]'
                )}
              >
                {/* Chart Rank */}
                <span className="w-4 sm:w-5 text-center font-bold text-xs sm:text-sm text-white/40 group-hover:text-white">
                  {idx + 1}
                </span>

                {/* Artwork */}
                <div className="relative w-10 h-10 sm:w-12 sm:h-12 rounded-xl overflow-hidden flex-shrink-0 bg-black/40">
                  <CachedImage
                    src={track.artworkUrl}
                    alt={track.title}
                    className="w-full h-full object-cover"
                  />
                  {isCurrent && isPlaying ? (
                    <div className="absolute inset-0 bg-black/50 backdrop-blur-[1px] flex items-center justify-center">
                      <MusicalWaves isPlaying={isPlaying} size="sm" color="#FA2D48" />
                    </div>
                  ) : (
                    <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                      <Play size={16} fill="white" className="text-white ml-0.5" />
                    </div>
                  )}
                </div>

                {/* Details */}
                <div className="flex-1 min-w-0 space-y-0.5">
                  <div className="flex items-center gap-1.5">
                    <p className={cn(
                      'text-xs sm:text-sm font-semibold truncate',
                      isCurrent ? 'text-[#FA2D48]' : 'text-white'
                    )}>
                      {track.title}
                    </p>
                    {(track as any).isExplicit && (
                      <span className="apple-badge-explicit">E</span>
                    )}
                  </div>
                  <p className="text-[11px] sm:text-xs text-white/50 truncate">
                    {track.artist}
                  </p>
                </div>

                {/* Actions */}
                <div className="flex items-center gap-1.5 sm:gap-2 text-white/40 opacity-0 group-hover:opacity-100 transition-opacity">
                  <button
                    onClick={(e) => toggleLike(track.id, e)}
                    className="p-1 hover:text-[#FA2D48]"
                  >
                    <Heart size={14} fill={likedIds.has(track.id) ? '#FA2D48' : 'none'} className={likedIds.has(track.id) ? 'text-[#FA2D48]' : ''} />
                  </button>
                  <span className="text-[10px] sm:text-[11px] font-mono pr-1 sm:pr-2">
                    {Math.floor(track.duration / 60)}:{(track.duration % 60).toString().padStart(2, '0')}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* ========================================================= */}
      {/* 4. BROWSE BY CATEGORY & MOOD (Apple Music Tiles with Photos) */}
      {/* ========================================================= */}
      <div className="space-y-4 pb-6">
        <div className="flex items-center justify-between">
          <h3 className="text-xl md:text-2xl font-bold tracking-tight text-white">
            Browse by Genre & Mood
          </h3>
          <button
            onClick={() => onNavigateTab('browse')}
            className="text-xs font-semibold text-[#FA2D48] hover:underline"
          >
            See All
          </button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 xl:grid-cols-8 short-land:grid-cols-4 gap-2.5 sm:gap-3 short-land:gap-2">
          {APPLE_CATEGORIES.map(cat => (
            <div
              key={cat.id}
              onClick={() => onNavigateTab('browse')}
              className="group relative h-24 sm:h-28 short-land:h-16 rounded-2xl p-3 sm:p-4 short-land:p-2.5 flex flex-col justify-between cursor-pointer overflow-hidden shadow-[0_8px_24px_rgba(0,0,0,0.4),inset_0_1px_1px_rgba(255,255,255,0.2)] border border-white/15 hover:border-white/30 active:scale-95 transition-all bg-black/40 backdrop-blur-2xl"
            >
              <div className="absolute top-0 left-0 right-0 h-[1px] bg-gradient-to-r from-transparent via-white/30 to-transparent pointer-events-none z-10" />
              {cat.imageUrl && (
                <CachedImage
                  src={cat.imageUrl}
                  alt={cat.title}
                  className="absolute inset-0 w-full h-full object-cover brightness-[0.55] group-hover:scale-105 group-hover:brightness-[0.65] transition-all duration-500 pointer-events-none"
                />
              )}
              <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/30 to-black/20 pointer-events-none" />
              <span className="relative z-10 text-xs sm:text-sm font-extrabold text-white tracking-tight drop-shadow-md">
                {cat.title}
              </span>
            </div>
          ))}
        </div>
      </div>
      {menuTrack && (
        <div className="fixed inset-0 z-[300] bg-black/30 backdrop-blur-sm" onClick={() => setMenuTrack(null)}>
          <div className="absolute bg-black/40 backdrop-blur-3xl rounded-2xl p-2 space-y-0.5 w-56 shadow-2xl border border-white/20" style={{left: Math.max(8, Math.min(menuPos.x, (typeof window!=='undefined'?window.innerWidth-232:menuPos.x))), top: (typeof window!=='undefined' && menuPos.y + 180 > window.innerHeight) ? menuPos.y - 180 : menuPos.y}} onClick={(e) => e.stopPropagation()}>
            <button className="w-full text-left px-3 py-2 rounded-lg hover:bg-white/10 text-white text-sm" onClick={() => { onPlayTrack(menuTrack); setMenuTrack(null); }}>Play</button>
            <button className="w-full text-left px-3 py-2 rounded-lg hover:bg-white/10 text-white text-sm" onClick={() => { onAddToQueue?.(menuTrack); setMenuTrack(null); }}>Add to Queue (Last)</button>
            <button className="w-full text-left px-3 py-2 rounded-lg hover:bg-white/10 text-white text-sm" onClick={() => { onAddToLiked?.(menuTrack); setMenuTrack(null); }}>Add to Liked Songs</button>
            <button className="w-full text-left px-3 py-2 rounded-lg hover:bg-white/10 text-white/50 text-sm" onClick={() => setMenuTrack(null)}>Cancel</button>
          </div>
        </div>
      )}
    </div>
  );
}
