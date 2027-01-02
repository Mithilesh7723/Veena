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

  const initialSrc = (safeSrc ? (getMemoryCachedImageUrl(safeSrc) || safeSrc) : VEENA_DEFAULT_ARTWORK);
  const [resolvedSrc, setResolvedSrc] = useState<string>(initialSrc);
  const [defaultArtFailed, setDefaultArtFailed] = useState(false);
  const [isLoaded, setIsLoaded] = useState(false);
  const failed = useRef(new Set<string>());
  const upgraded = useRef(false);
  const latestSrcRef = useRef(safeSrc);
  latestSrcRef.current = safeSrc;

  useEffect(() => {
    failed.current.clear();
    upgraded.current = false;
    setDefaultArtFailed(false);
    setResolvedSrc(initialSrc);
    setIsLoaded(false);
    if (!videoPath) return;
    let disposed = false;
    // Show the exact Search/vinyl thumbnail while a better version decodes.
    // Missing YouTube images sometimes return a 120px placeholder with HTTP 200.
    const upgrade = new Image();
    upgrade.decoding = 'async';
    upgrade.onload = () => {
      if (disposed || upgrade.naturalWidth < 640 || latestSrcRef.current !== safeSrc) return;
      upgraded.current = true;
      setDefaultArtFailed(false);
      setResolvedSrc(highVideoSrc);
    };
    if (initialSrc !== highVideoSrc) upgrade.src = highVideoSrc;
    if (!initialSrc.startsWith('blob:')) {
      void getIndexedDbCachedImageUrl(safeSrc).then(cached => {
        if (cached && !disposed && !upgraded.current && !failed.current.has(cached)) setResolvedSrc(cached);
      }).catch(() => {});
    }
    return () => { disposed = true; upgrade.onload = null; };
  }, [safeSrc, highVideoSrc, videoPath]);

  async function retry() {
    if (resolvedSrc === VEENA_DEFAULT_ARTWORK) {
      setDefaultArtFailed(true);
      return;
    }
    failed.current.add(resolvedSrc);
    const variants = videoPath ? ['hqdefault','mqdefault','sddefault'].map(name => videoPath+'/'+name+'.jpg') : [];
    if (safeSrc.includes('/sddefault.jpg')) variants.unshift(safeSrc.replace('/sddefault.jpg','/hqdefault.jpg'));
    const next = [getMemoryCachedImageUrl(safeSrc),safeSrc,...variants].find(url => url && !failed.current.has(url));
    if (next) { setResolvedSrc(next); return; }
    const cached = await getIndexedDbCachedImageUrl(safeSrc).catch(() => null);
    if (latestSrcRef.current !== safeSrc || (upgraded.current && !failed.current.has(highVideoSrc))) return;
    setResolvedSrc(cached && !failed.current.has(cached) ? cached : VEENA_DEFAULT_ARTWORK);
  }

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
      onError={retry}
      onLoad={(event) => {
        if (videoPath && resolvedSrc !== VEENA_DEFAULT_ARTWORK && event.currentTarget.naturalWidth <= 120) {
          void retry();
          return;
        }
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
