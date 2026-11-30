import React from 'react';
import { Headphones, Disc, Waves, Sparkles, Mic, User } from 'lucide-react';
import { cn } from '@/lib/utils';

export interface AvatarPreset {
  id: string;
  name: string;
}

export const AVATAR_PRESETS: AvatarPreset[] = [
  { id: 'headphones', name: 'Studio' },
  { id: 'vinyl', name: 'Vinyl' },
  { id: 'waveform', name: 'Wave' },
  { id: 'star', name: 'Star' },
  { id: 'mic', name: 'Vocal' },
];

export function getUserAvatar(): string {
  try {
    const saved = localStorage.getItem('veena_user_avatar');
    if (saved && AVATAR_PRESETS.some((p) => p.id === saved)) {
      return saved;
    }
    if (saved === 'custom' && localStorage.getItem('veena_custom_avatar_img')) {
      return 'custom';
    }
    if (localStorage.getItem('veena_custom_avatar_img')) {
      return 'custom';
    }
    return 'headphones';
  } catch (_) {
    return 'headphones';
  }
}

export function setUserAvatar(id: string): void {
  try {
    localStorage.setItem('veena_user_avatar', id);
    if (id !== 'custom') {
      localStorage.removeItem('veena_custom_avatar_img');
    }
  } catch (_) {}
}

export function getCustomAvatarImage(): string | null {
  try {
    return localStorage.getItem('veena_custom_avatar_img');
  } catch (_) {
    return null;
  }
}

export function setCustomAvatarImage(dataUrl: string | null): void {
  try {
    if (dataUrl) {
      localStorage.setItem('veena_custom_avatar_img', dataUrl);
      localStorage.setItem('veena_user_avatar', 'custom');
    } else {
      localStorage.removeItem('veena_custom_avatar_img');
    }
  } catch (_) {}
}

interface AvatarIconProps {
  id?: string;
  size?: number;
  className?: string;
}

export default function AvatarIcon({ id = 'headphones', size = 18, className }: AvatarIconProps) {
  if (id === 'custom') {
    const customImg = getCustomAvatarImage();
    if (customImg) {
      return (
        <img
          src={customImg}
          alt="Avatar"
          className={cn('w-full h-full object-cover rounded-full', className)}
        />
      );
    }
  }

  switch (id) {
    case 'vinyl':
      return <Disc size={size} strokeWidth={1.5} className={cn('text-white/80', className)} />;
    case 'waveform':
      return <Waves size={size} strokeWidth={1.5} className={cn('text-white/80', className)} />;
    case 'star':
      return <Sparkles size={size} strokeWidth={1.5} className={cn('text-white/80', className)} />;
    case 'mic':
      return <Mic size={size} strokeWidth={1.5} className={cn('text-white/80', className)} />;
    case 'headphones':
    default:
      return <Headphones size={size} strokeWidth={1.5} className={cn('text-white/80', className)} />;
  }
}
