'use client';

import { useState } from 'react';

/**
 * Uniform thumbnail for media-library files: every file sits centred in the same tile on a
 * white ground. Tall images, and comb photos (shot upright, about 1:7), are laid on their side
 * so they fill the tile instead of showing as a thin sliver.
 */
export function MediaThumb({
  src,
  alt,
  video = false,
  controls = false,
  comb = false,
  className = '',
}: {
  src: string;
  alt: string;
  video?: boolean;
  controls?: boolean;
  /** A comb photo: laid flat whenever it is portrait or square (they are shot upright). */
  comb?: boolean;
  className?: string;
}) {
  const [tall, setTall] = useState(false);
  const check = (el: HTMLImageElement) =>
    setTall(comb ? el.naturalHeight >= el.naturalWidth : el.naturalHeight > el.naturalWidth * 1.5);

  return (
    <div className={`@container relative overflow-hidden bg-white ${className}`}>
      {video ? (
        <video src={src} muted controls={controls} preload="metadata" className="absolute inset-0 size-full object-cover" />
      ) : (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={src}
          alt={alt}
          loading="lazy"
          decoding="async"
          draggable={false}
          // Cached images can finish before React attaches onLoad, so check on mount too.
          ref={(el) => {
            if (el?.complete && el.naturalWidth) check(el);
          }}
          onLoad={(e) => check(e.currentTarget)}
          className={
            tall
              ? // Rotated: its long side runs across the tile's width.
                'absolute left-1/2 top-1/2 h-[88cqw] w-auto max-w-none -translate-x-1/2 -translate-y-1/2 -rotate-90'
              : 'absolute inset-0 m-auto max-h-[86%] max-w-[86%] object-contain'
          }
        />
      )}
    </div>
  );
}
