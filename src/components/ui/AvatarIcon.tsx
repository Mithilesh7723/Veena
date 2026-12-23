import React from 'react';

export const AVATAR_PRESETS = [
  ['raag','Raag'], ['vinyl','Noir'], ['waveform','Echo'],
  ['headphones','Velvet'], ['mic','Muse'], ['cassette','Mixtape'],
  ['eclipse','Eclipse'], ['tabla','Sur'], ['chrome','Resonance'],
  ['star','Flare'], ['initials','Monogram'],
].map(([id,name]) => ({id,name}));

const photoKey = 'veena_custom_avatar_img';
const avatarKey = 'veena_user_avatar';
export function getCustomAvatarImage() {
  try { return localStorage.getItem(photoKey); } catch { return null; }
}
export function getUserAvatar() {
  try {
    const saved = localStorage.getItem(avatarKey);
    if (saved && AVATAR_PRESETS.some(p => p.id === saved)) return saved;
    if (getCustomAvatarImage()) return 'custom';
    if (localStorage.getItem('veena_profile_display_name')) return 'headphones';
  } catch {}
  return 'raag';
}

export function saveAvatar(id: string, photo: string | null) {
  const old = localStorage.getItem(avatarKey);
  localStorage.setItem(avatarKey, id);
  try {
    if (photo === null) localStorage.removeItem(photoKey);
    else if (photo !== getCustomAvatarImage()) localStorage.setItem(photoKey, photo);
  } catch (error) {
    if (old === null) localStorage.removeItem(avatarKey);
    else localStorage.setItem(avatarKey, old);
    throw error;
  }
}

interface Props {id: string; name: string; photo?: string | null}
export default function AvatarIcon({id,name,photo}: Props) {
  const base = 'block w-full h-full rounded-full overflow-hidden';
  if (id === 'custom') {
    const src = photo ?? getCustomAvatarImage();
    if (src) return <img alt="" src={src} className={base+' object-cover'} />;
  }
  if (id === 'initials') {
    const letters = name.trim().split(/\s+/).slice(0,2).map(w=>Array.from(w)[0]).join('').toUpperCase();
    return <svg viewBox="0 0 100 100" className={base} style={{background:'radial-gradient(at 25% 0%,#694634,#1f1211 80%)'}} aria-hidden>
      <text x="50" y="65" fill="#ffe3b6" textAnchor="middle" fontFamily="serif" fontSize="44">{letters || 'V'}</text>
    </svg>;
  }
  if (id === 'star') return <span className={base} style={{background:'radial-gradient(circle,#0a0719 28%,transparent 43%,#090919 58%),conic-gradient(#ffc799,#e498d7,#7c8efa,#b8fff7,#ffc799)'}}/>;
  const slot = Math.max(0, AVATAR_PRESETS.findIndex(p=>p.id===id));
  return <span aria-hidden className={base} style={{backgroundImage:'url(/artwork/avatars.webp)',backgroundSize:'300% 300%',backgroundPosition:(slot%3)*50+'% '+Math.floor(slot/3)*50+'%'}}/>;
}
