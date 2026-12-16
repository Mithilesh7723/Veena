import React, { useState, useEffect, useRef } from 'react';
import { getMemoryCachedImageUrl, getIndexedDbCachedImageUrl } from '@/services/imageOfflineCache';
import { isSaavnPlaceholderImage, VEENA_DEFAULT_ARTWORK } from '@/services/saavnApi';
import { cn } from '@/lib/utils';
import { Music2 } from 'lucide-react';

interface CachedImageProps extends Omit<React.ImgHTMLAttributes<HTMLImageElement>, 'src'> {
  src?: string | null;
  alt?: string;
  className?: string;
  fallbackIconSize?: number;
  preferVideoThumbnail?: boolean;
}

export default function CachedImage({
  src,
  alt = '',
  className,
  fallbackIconSize = 20,
  preferVideoThumbnail = false,
  loading = 'lazy',
  decoding = 'async',
  onLoad,
  ...props
}: CachedImageProps) {
  const safeSrc = src && !isSaavnPlaceholderImage(src) ? src : '';
  const videoThumbnail = preferVideoThumbnail
    ? safeSrc.match(/^https:\/\/i\d*\.ytimg\.com\/vi(?:_webp)?\/([\w-]{11})\//i)
    : null;
  const videoPath = videoThumbnail ? `https://i.ytimg.com/vi/${videoThumbnail[1]}` : '';
  const highVideoSrc = videoPath ? `${videoPath}/maxresdefault.jpg` : '';
  const wideVideoSrc = videoPath ? `${videoPath}/mqdefault.jpg` : '';
  const initialSrc = highVideoSrc || (safeSrc ? (getMemoryCachedImageUrl(safeSrc) || safeSrc) : VEENA_DEFAULT_ARTWORK);
  const [resolvedSrc, setResolvedSrc] = useState<string>(initialSrc);
  const [defaultArtFailed, setDefaultArtFailed] = useState(false);
  const [isLoaded, setIsLoaded] = useState(false);
  const triedOfflineFallbackRef = useRef(false);
  const latestSrcRef = useRef(safeSrc);
  latestSrcRef.current = safeSrc;

  useEffect(() => {
    triedOfflineFallbackRef.current = false;
    setDefaultArtFailed(false);
    if (!safeSrc) {
      setResolvedSrc(VEENA_DEFAULT_ARTWORK);
      setIsLoaded(false);
      return;
    }

    // Use already-cached blob URL synchronously if present (e.g. offline/downloaded artwork);
    // otherwise hand the URL straight to Chromium's native C++ HTTP/2 parallel image cache.
    const memUrl = getMemoryCachedImageUrl(safeSrc);
    const nextUrl = highVideoSrc || memUrl || safeSrc;
    setResolvedSrc(nextUrl);
    setIsLoaded(nextUrl === VEENA_DEFAULT_ARTWORK);
  }, [safeSrc, highVideoSrc]);

  if (defaultArtFailed) {
    return (
      <div
        className={cn(
          'w-full h-full flex items-center justify-center bg-[#09090D] text-[#D4AF37]/60',
          className
        )}
      >
        <Music2 size={fallbackIconSize} />
      </div>
    );
  }

  return (
    <img
      src={resolvedSrc}
      alt={alt}
      loading={resolvedSrc === VEENA_DEFAULT_ARTWORK ? 'eager' : loading}
      decoding={decoding}
      onError={() => {
        if (highVideoSrc && resolvedSrc === highVideoSrc) {
          setResolvedSrc(wideVideoSrc);
          return;
        }
        if (wideVideoSrc && resolvedSrc === wideVideoSrc && wideVideoSrc !== safeSrc) {
          setResolvedSrc(getMemoryCachedImageUrl(safeSrc) || (safeSrc === highVideoSrc ? VEENA_DEFAULT_ARTWORK : safeSrc));
          return;
        }
        if (resolvedSrc === VEENA_DEFAULT_ARTWORK) {
          setDefaultArtFailed(true);
          return;
        }
        if (resolvedSrc.includes('/sddefault.jpg')) {
          setResolvedSrc(resolvedSrc.replace('/sddefault.jpg', '/hqdefault.jpg'));
          return;
        }
        if (safeSrc && !triedOfflineFallbackRef.current) {
          triedOfflineFallbackRef.current = true;
          const requestedSrc = safeSrc;
          getIndexedDbCachedImageUrl(requestedSrc)
            .then((cachedUrl) => {
              if (latestSrcRef.current !== requestedSrc) return;
              if (cachedUrl && cachedUrl !== resolvedSrc) {
                setResolvedSrc(cachedUrl);
              } else if (resolvedSrc !== requestedSrc && !resolvedSrc.includes('hqdefault.jpg')) {
                setResolvedSrc(requestedSrc);
              } else {
                setResolvedSrc(VEENA_DEFAULT_ARTWORK);
              }
            })
            .catch(() => {
              if (latestSrcRef.current === requestedSrc) setResolvedSrc(VEENA_DEFAULT_ARTWORK);
            });
          return;
        }
        if (safeSrc && resolvedSrc !== safeSrc && !resolvedSrc.includes('hqdefault.jpg')) {
          setResolvedSrc(safeSrc);
        } else {
          setResolvedSrc(VEENA_DEFAULT_ARTWORK);
        }
      }}
      onLoad={(event) => {
        setIsLoaded(true);
        onLoad?.(event);
      }}
      className={cn(
        'transition-opacity duration-200',
        isLoaded || resolvedSrc === VEENA_DEFAULT_ARTWORK ? 'opacity-100' : 'opacity-85 bg-white/[0.04]',
        className
      )}
      {...props}
    />
  );
}

export { CachedImage, VEENA_DEFAULT_ARTWORK };
