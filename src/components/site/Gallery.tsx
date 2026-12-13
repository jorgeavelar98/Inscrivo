'use client'

import { useCallback, useEffect, useState } from 'react'
import { useMessages } from '@/lib/i18n/provider'
import { fmt } from '@/lib/i18n/locale'
import { Icon } from '@/components/ui/Icon'

export interface GalleryImage {
  url: string
  caption: string | null
}

/** A photo grid with a keyboard-friendly lightbox (ported from InscrivoSites). */
export function Gallery({ photos }: { photos: GalleryImage[] }) {
  const m = useMessages()
  const [index, setIndex] = useState<number | null>(null)
  const close = useCallback(() => setIndex(null), [])
  const step = useCallback((d: number) => setIndex((i) => (i === null ? null : (i + d + photos.length) % photos.length)), [photos.length])

  useEffect(() => {
    if (index === null) return
    document.body.style.overflow = 'hidden'
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
      else if (e.key === 'ArrowLeft') step(-1)
      else if (e.key === 'ArrowRight') step(1)
    }
    window.addEventListener('keydown', onKey)
    return () => {
      document.body.style.overflow = ''
      window.removeEventListener('keydown', onKey)
    }
  }, [index, close, step])

  if (!photos.length) return <p className="text-center text-site-muted">{m.site.noPhotos}</p>

  return (
    <>
      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3">
        {photos.map((p, i) => (
          <button key={p.url} type="button" onClick={() => setIndex(i)} aria-label={p.caption ?? fmt(m.site.viewPhoto, { n: i + 1 })}
            className="group relative aspect-[4/3] overflow-hidden rounded-xl bg-site-surface focus:outline-none focus-visible:ring-2 focus-visible:ring-brand">
            {/* eslint-disable-next-line @next/next/no-img-element -- owner uploads */}
            <img src={p.url} alt={p.caption ?? ''} loading="lazy" className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105" />
          </button>
        ))}
      </div>
      {index !== null && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-black/90 p-4" onClick={close}>
          <button type="button" aria-label={m.common.close} className="absolute right-4 top-4 p-2 text-white/80 hover:text-white" onClick={close}>
            <Icon name="x" className="h-7 w-7" />
          </button>
          {photos.length > 1 && (
            <>
              <button type="button" aria-label={m.site.previousPhoto} className="absolute left-2 p-3 text-white/80 hover:text-white" onClick={(e) => { e.stopPropagation(); step(-1) }}>
                <Icon name="chevronLeft" className="h-8 w-8" />
              </button>
              <button type="button" aria-label={m.site.nextPhoto} className="absolute right-2 p-3 text-white/80 hover:text-white" onClick={(e) => { e.stopPropagation(); step(1) }}>
                <Icon name="chevronRight" className="h-8 w-8" />
              </button>
            </>
          )}
          <figure className="max-h-full max-w-5xl" onClick={(e) => e.stopPropagation()}>
            {/* eslint-disable-next-line @next/next/no-img-element -- owner uploads */}
            <img src={photos[index].url} alt={photos[index].caption ?? ''} className="max-h-[85vh] w-auto rounded-lg object-contain" />
            {photos[index].caption && <figcaption className="mt-3 text-center text-sm text-white/80">{photos[index].caption}</figcaption>}
          </figure>
        </div>
      )}
    </>
  )
}
