import React, { useState, useEffect } from 'react';
import { getCachedImageUrl } from '@/services/imageOfflineCache';
import { cn } from '@/lib/utils';
import { Music2 } from 'lucide-react';

interface CachedImageProps extends Omit<React.ImgHTMLAttributes<HTMLImageElement>, 'src'> {
  src?: string | null;
  alt?: string;
  className?: string;
  fallbackIconSize?: number;
}

export default function CachedImage({
  src,
  alt = '',
  className,
  fallbackIconSize = 20,
  ...props
}: CachedImageProps) {
  const [resolvedSrc, setResolvedSrc] = useState<string>(src || '');
  const [hasError, setHasError] = useState(!src);
  const [isLoaded, setIsLoaded] = useState(false);

  useEffect(() => {
    let active = true;
    setResolvedSrc(src || '');
    setHasError(!src);
    setIsLoaded(false);

    if (!src) {
      setHasError(true);
      return;
    }

    getCachedImageUrl(src)
      .then((url) => {
        if (active) {
          setResolvedSrc(url);
        }
      })
      .catch(() => {
        if (active) {
          setResolvedSrc(src);
        }
      });

    return () => {
      active = false;
    };
  }, [src]);

  if (hasError) {
    return (
      <div
        className={cn(
          'w-full h-full flex items-center justify-center bg-[#1A1A1E] text-white/30',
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
      onError={() => {
        if (src && resolvedSrc !== src) {
          setResolvedSrc(src);
        } else {
          setHasError(true);
        }
      }}
      onLoad={() => setIsLoaded(true)}
      className={cn(
        'transition-opacity duration-300',
        isLoaded ? 'opacity-100' : 'opacity-80',
        className
      )}
      {...props}
    />
  );
}

export { CachedImage };
