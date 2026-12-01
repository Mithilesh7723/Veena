import React, { useState } from 'react';
import { Play, ChevronRight, Music, Disc3 } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { Track } from '@/types/music';
import { CURATED_TRACKS, CURATED_ALBUMS, APPLE_CATEGORIES } from '@/services/musicApi';
import { CachedImage } from './ui/CachedImage';

interface BrowseViewProps {
  onPlayTrack: (track: Track) => void;
  onPlayAlbum: (tracks: Track[], title: string, artworkUrl?: string) => void;
  onOpenVault: () => void;
}

export default function BrowseView({
  onPlayTrack,
  onPlayAlbum,
  onOpenVault,
}: BrowseViewProps) {
  const [selectedFilter, setSelectedFilter] = useState<'all' | 'charts' | 'new'>('all');

  const CHARTS = [
    { id: 'chart_global', title: 'Top 100: Global', subtitle: 'The most-played tracks right now worldwide', artworkUrl: 'https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600&h=600&fit=crop&q=90', color: 'from-[#FA2D48] to-[#9B51E0]' },
    { id: 'chart_usa', title: 'Top 100: USA', subtitle: 'Daily updated hits across America', artworkUrl: 'https://images.unsplash.com/photo-1508700115892-45ecd05ae2ad?w=600&h=600&fit=crop&q=90', color: 'from-[#007AFF] to-[#00F0FF]' },
    { id: 'chart_india', title: 'Top 100: India', subtitle: 'Trending Bollywood, Punjabi & Indie hits', artworkUrl: 'https://images.unsplash.com/photo-1511379938547-c1f69419868d?w=600&h=600&fit=crop&q=90', color: 'from-[#FF9500] to-[#FF2D55]' },
    { id: 'chart_uk', title: 'Top 100: UK', subtitle: 'Leading charts across the United Kingdom', artworkUrl: 'https://images.unsplash.com/photo-1493225457124-a3eb161ffa5f?w=600&h=600&fit=crop&q=90', color: 'from-[#5856D6] to-[#AF52DE]' },
  ];

  return (
    <div className="h-full overflow-y-auto px-3 sm:px-6 md:px-8 pt-4 short-land:pt-2 pb-[calc(8rem+env(safe-area-inset-bottom,0px))] short-land:pb-[calc(6.5rem+env(safe-area-inset-bottom,0px))] lg:pb-28 space-y-8 sm:space-y-10 short-land:space-y-4 max-w-[1600px] mx-auto">
      {/* ========================================================= */}
      {/* HEADER */}
      {/* ========================================================= */}
      <div className="flex flex-col gap-1 pb-1 short-land:flex-row short-land:items-baseline short-land:gap-3">
        <h1 className="text-2xl sm:text-3xl md:text-4xl short-land:text-xl font-extrabold tracking-tight text-white">
          Browse
        </h1>
        <p className="text-xs md:text-sm text-white/50 font-medium">
          New music, global charts, and curated studio playlists
        </p>
      </div>

      {/* FILTER PILLS (Liquid Glass Bubbles) */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1 scrollbar-none">
        {[
          { id: 'all', label: 'All Music' },
          { id: 'charts', label: 'City & Global Charts' },
          { id: 'new', label: 'New Releases' },
        ].map(filter => (
          <button
            key={filter.id}
            onClick={() => setSelectedFilter(filter.id as any)}
            className={cn(
              'px-4 py-2 rounded-full text-xs font-semibold whitespace-nowrap transition-all active:scale-95',
              selectedFilter === filter.id
                ? 'bg-[#FA2D48] text-white shadow-[0_4px_16px_rgba(250,45,72,0.45),inset_0_1px_1px_rgba(255,255,255,0.35)]'
                : 'bg-white/[0.08] backdrop-blur-2xl border border-white/20 text-white/70 hover:text-white hover:bg-white/15 shadow-[0_4px_16px_rgba(0,0,0,0.3),inset_0_1px_1.5px_rgba(255,255,255,0.35),inset_0_-1px_1px_rgba(255,255,255,0.08)]'
            )}
          >
            {filter.label}
          </button>
        ))}
      </div>

      {/* ========================================================= */}
      {/* DAILY TOP 100 CHARTS */}
      {/* ========================================================= */}
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-xl md:text-2xl font-bold tracking-tight text-white">
            Daily Top 100
          </h2>
          <span className="text-xs text-white/40">Updated Daily</span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-4 2xl:grid-cols-5 short-land:grid-cols-4 gap-3 sm:gap-4 short-land:gap-2.5">
          {CHARTS.map(chart => (
            <div
              key={chart.id}
              onClick={() => {
                const tracks = CURATED_TRACKS.map(t => ({
                  ...t,
                  source: 'lossless' as const,
                  quality: 'lossless' as const,
                  isLossless: true,
                } as Track));
                onPlayAlbum(tracks, chart.title, chart.artworkUrl);
              }}
              className="group relative rounded-2xl overflow-hidden bg-black/40 backdrop-blur-3xl border border-white/15 p-4 short-land:p-2.5 cursor-pointer hover:border-white/30 hover:bg-black/50 transition-all shadow-[0_12px_36px_rgba(0,0,0,0.6),inset_0_1px_1.5px_rgba(255,255,255,0.25)] active:scale-[0.98]"
            >
              <div className="absolute top-0 left-4 right-4 h-[1px] bg-gradient-to-r from-transparent via-white/30 to-transparent pointer-events-none" />
              <div className="relative aspect-square rounded-xl overflow-hidden mb-3 short-land:mb-2">
                <CachedImage
                  src={chart.artworkUrl}
                  alt={chart.title}
                  className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                />
                <div className={cn('absolute inset-0 bg-gradient-to-t opacity-40', chart.color)} />
                <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                  <div className="w-12 h-12 rounded-full bg-[#FA2D48] text-white flex items-center justify-center shadow-2xl active:scale-95 transition-transform">
                    <Play size={20} fill="currentColor" className="ml-0.5" />
                  </div>
                </div>
              </div>
              <p className="text-sm font-bold text-white group-hover:text-[#FA2D48] transition-colors truncate">
                {chart.title}
              </p>
              <p className="text-xs text-white/50 truncate mt-0.5">
                {chart.subtitle}
              </p>
            </div>
          ))}
        </div>
      </div>

      {/* ========================================================= */}
      {/* NEW MUSIC THIS WEEK */}
      {/* ========================================================= */}
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-xl md:text-2xl font-bold tracking-tight text-white">
            New Releases
          </h2>
          <button
            onClick={() => onPlayAlbum(CURATED_TRACKS as Track[], 'New Releases')}
            className="text-xs font-semibold text-[#FA2D48] hover:underline"
          >
            Play All
          </button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 2xl:grid-cols-8 short-land:grid-cols-5 gap-2.5 sm:gap-3.5 md:gap-4 short-land:gap-2.5">
          {CURATED_ALBUMS.map(album => (
            <div
              key={album.id}
              onClick={() => onPlayAlbum(CURATED_TRACKS.slice(0, 4) as Track[], album.title, album.artworkUrl)}
              className="group cursor-pointer space-y-2"
            >
              <div className="relative aspect-square rounded-xl overflow-hidden bg-black/40 backdrop-blur-xl border border-white/10 shadow-lg">
                <CachedImage
                  src={album.artworkUrl}
                  alt={album.title}
                  className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                />
                <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                  <div className="w-10 h-10 rounded-full bg-[#FA2D48] text-white flex items-center justify-center shadow-lg">
                    <Play size={18} fill="currentColor" className="ml-0.5" />
                  </div>
                </div>
              </div>
              <p className="text-xs font-semibold text-white truncate group-hover:text-[#FA2D48] transition-colors">
                {album.title}
              </p>
              <p className="text-[11px] text-white/50 truncate">
                {album.artist}
              </p>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
