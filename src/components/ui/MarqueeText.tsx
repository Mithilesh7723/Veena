import React, { useEffect, useRef, useState, useCallback } from 'react';
import { cn } from '@/lib/utils';

interface MarqueeTextProps {
  text: string;
  active?: boolean;
  className?: string;
  containerClassName?: string;
  gapPx?: number;
  speedPxPerSec?: number;
  pauseSec?: number;
  edgeFadePx?: number;
  as?: 'span' | 'p' | 'h1' | 'h2' | 'h3' | 'h4' | 'div';
}

/**
 * Apple Music-style paced auto-sliding marquee.
 * Measures real overflow via ResizeObserver, stays static with ellipsis when text fits
 * or when not focused (`active = false`), and runs on Chromium's compositor thread via
 * Web Animations API when overflowing so long titles/artists glide smoothly at 120Hz.
 */
export default function MarqueeText({
  text,
  active = true,
  className,
  containerClassName,
  gapPx = 40,
  speedPxPerSec = 34,
  pauseSec = 1.8,
  edgeFadePx = 12,
  as: Tag = 'span',
}: MarqueeTextProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const measureRef = useRef<HTMLSpanElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);

  const [metrics, setMetrics] = useState<{ overflow: boolean; textWidth: number }>({
    overflow: false,
    textWidth: 0,
  });

  const measure = useCallback(() => {
    const container = containerRef.current;
    const measureEl = measureRef.current;
    if (!container || !measureEl) return;

    const containerWidth = container.clientWidth;
    // Skip measurement while container is display:none / unmounted layout (width === 0)
    if (containerWidth <= 4) {
      setMetrics((prev) => (prev.overflow ? { overflow: false, textWidth: 0 } : prev));
      return;
    }

    const textWidth = Math.ceil(measureEl.scrollWidth);
    const overflow = textWidth > containerWidth + 2;
    setMetrics((prev) =>
      prev.overflow === overflow && prev.textWidth === textWidth
        ? prev
        : { overflow, textWidth }
    );
  }, []);

  useEffect(() => {
    if (!active) {
      setMetrics((prev) => (prev.overflow ? { overflow: false, textWidth: 0 } : prev));
      return;
    }

    measure();

    const container = containerRef.current;
    const measureEl = measureRef.current;
    if (!container || typeof ResizeObserver === 'undefined') return;

    const ro = new ResizeObserver(() => measure());
    ro.observe(container);
    if (measureEl) ro.observe(measureEl);

    let cancelled = false;
    if (document.fonts?.ready) {
      document.fonts.ready.then(() => {
        if (!cancelled) measure();
      }).catch(() => {});
    }

    return () => {
      cancelled = true;
      ro.disconnect();
    };
  }, [text, active, measure]);

  useEffect(() => {
    const track = trackRef.current;
    if (!track || !active || !metrics.overflow || metrics.textWidth <= 0) return;
    if (typeof track.animate !== 'function') return;
    if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      return;
    }

    const distancePx = metrics.textWidth + gapPx;
    const glideSec = Math.max(1.8, distancePx / speedPxPerSec);
    const totalSec = pauseSec + glideSec;
    const holdRatio = Math.min(0.65, Math.max(0.12, pauseSec / totalSec));

    let anim: Animation | null = null;
    try {
      anim = track.animate(
        [
          { transform: 'translate3d(0, 0, 0)', offset: 0 },
          { transform: 'translate3d(0, 0, 0)', offset: holdRatio, easing: 'linear' },
          { transform: `translate3d(-${distancePx}px, 0, 0)`, offset: 1 },
        ],
        {
          duration: totalSec * 1000,
          iterations: Infinity,
        }
      );
      if (typeof document !== 'undefined' && document.hidden) {
        anim.pause();
      }
    } catch {
      return;
    }

    const onVisibility = () => {
      if (!anim) return;
      try {
        if (document.hidden) anim.pause();
        else anim.play();
      } catch {}
    };

    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      try { anim?.cancel(); } catch {}
    };
  }, [active, metrics.overflow, metrics.textWidth, gapPx, speedPxPerSec, pauseSec, text]);

  if (!active) {
    return (
      <div
        title={text}
        className={cn('relative overflow-hidden min-w-0 max-w-full', containerClassName)}
      >
        <Tag className={cn('block truncate leading-snug', className)}>{text}</Tag>
      </div>
    );
  }

  const shouldSlide = active && metrics.overflow;

  const maskGradient = shouldSlide
    ? `linear-gradient(to right, rgba(0,0,0,0.85) 0px, black 6px, black calc(100% - ${edgeFadePx}px), transparent 100%)`
    : undefined;

  return (
    <div
      ref={containerRef}
      title={text}
      className={cn('relative overflow-hidden min-w-0 max-w-full', containerClassName)}
      style={
        shouldSlide
          ? {
              maskImage: maskGradient,
              WebkitMaskImage: maskGradient,
            }
          : undefined
      }
    >
      {/* Hidden intrinsic single-line probe matching typography exactly */}
      <span
        ref={measureRef}
        aria-hidden="true"
        className={cn(
          'pointer-events-none select-none invisible absolute left-0 top-0 whitespace-nowrap leading-snug',
          className
        )}
      >
        {text}
      </span>

      {shouldSlide ? (
        <div
          ref={trackRef}
          className="flex w-max whitespace-nowrap will-change-transform"
        >
          <Tag className={cn('whitespace-nowrap inline-block leading-snug', className)}>{text}</Tag>
          <span
            aria-hidden="true"
            className={cn('whitespace-nowrap inline-block leading-snug', className)}
            style={{ paddingLeft: `${gapPx}px` }}
          >
            {text}
          </span>
        </div>
      ) : (
        <Tag className={cn('block truncate leading-snug', className)}>{text}</Tag>
      )}
    </div>
  );
}
