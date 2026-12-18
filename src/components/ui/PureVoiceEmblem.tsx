import { useId } from 'react';
import { cn } from '@/lib/utils';

export type PureVoiceEmblemState = 'idle' | 'syncing' | 'active';

interface PureVoiceEmblemProps {
  size?: number;
  state?: PureVoiceEmblemState;
  className?: string;
}

/**
 * Minimal audiophile acoustic broadcast mark for PureVoice (Flare Acoustic Engine).
 */
export default function PureVoiceEmblem({
  size = 13,
  state = 'idle',
  className,
}: PureVoiceEmblemProps) {
  const uid = useId().replace(/:/g, '');
  const gradId = `pv-crest-${uid}`;
  const colored = state === 'active' || state === 'syncing';

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className={cn(
        'shrink-0 overflow-visible',
        state === 'syncing' && 'pv-prism-sync',
        state === 'active' && 'pv-radio-active',
        className
      )}
    >
      <defs>
        <linearGradient id={gradId} x1="3" y1="4" x2="21" y2="20" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FA2D48" />
          <stop offset="52%" stopColor="#FFB899" />
          <stop offset="100%" stopColor="#FFF7F0" />
        </linearGradient>
      </defs>
      {/* Pure acoustic core */}
      <circle
        cx="12"
        cy="12"
        r="2.1"
        fill={colored ? `url(#${gradId})` : 'currentColor'}
        className={state === 'active' ? 'pv-radio-core' : undefined}
      />
      {/* Inner broadcast pulse arc */}
      <path
        d="M8.1 7.6A6 6 0 0 0 8.1 16.4M15.9 7.6A6 6 0 0 1 15.9 16.4"
        stroke={colored ? `url(#${gradId})` : 'currentColor'}
        strokeWidth="1.85"
        strokeLinecap="round"
        className={state === 'active' ? 'pv-radio-inner' : undefined}
      />
      {/* Outer broadcast pulse arc */}
      <path
        d="M4.9 4.9A10.2 10.2 0 0 0 4.9 19.1M19.1 4.9A10.2 10.2 0 0 1 19.1 19.1"
        stroke={colored ? `url(#${gradId})` : 'currentColor'}
        strokeOpacity={colored ? '0.92' : '0.6'}
        strokeWidth="1.65"
        strokeLinecap="round"
        className={state === 'active' ? 'pv-radio-outer' : undefined}
      />
    </svg>
  );
}
