import { CheckCircle2, Download } from 'lucide-react';

interface DownloadIndicatorProps {
  busy: boolean;
  downloaded: boolean;
  percent?: number;
}

export default function DownloadIndicator({ busy, downloaded, percent = 0 }: DownloadIndicatorProps) {
  if (!busy) {
    return downloaded ? <CheckCircle2 size={16} /> : <Download size={16} />;
  }

  const hasProgress = percent > 0;
  return (
    <span className="relative grid h-4 w-4 place-items-center" aria-hidden="true">
      <svg viewBox="0 0 16 16" className="h-4 w-4">
        <circle cx="8" cy="8" r="6" stroke="currentColor" strokeOpacity=".2" strokeWidth="1.5" fill="none" />
        <circle
          cx="8"
          cy="8"
          r="6"
          pathLength="100"
          stroke="currentColor"
          strokeWidth="1.5"
          fill="none"
          strokeDasharray={hasProgress ? `${percent} 100` : '28 100'}
          strokeLinecap="round"
          className={hasProgress ? 'origin-center -rotate-90' : 'origin-center motion-safe:animate-spin'}
        />
      </svg>
      {hasProgress && (
        <span className="absolute font-mono text-[6px] font-bold leading-none text-white">{percent}</span>
      )}
    </span>
  );
}
