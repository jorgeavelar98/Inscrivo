'use client'

import { useMessages } from '@/lib/i18n/provider'
import { fmt } from '@/lib/i18n/locale'
import type { Photo } from '@/lib/catalog/schema'
import { Button } from '@/components/ui/Button'
import { ImageUpload } from '@/components/dashboard/ImageUpload'

/** An item's photos: the first is the cover. Uploads go to business-media/<id>/catalog/. */
export function PhotosEditor({ businessId, photos, onChange, max = 6 }: { businessId: string; photos: Photo[]; onChange: (photos: Photo[]) => void; max?: number }) {
  const m = useMessages()
  const c = m.catalog
  return (
    <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
      {photos.map((photo, index) => (
        <div key={photo.path} className="flex flex-col gap-1">
          <ImageUpload
            businessId={businessId}
            folder="catalog"
            aspect="aspect-square"
            label={fmt(c.photoN, { n: index + 1 })}
            value={photo.path}
            onChange={(path) => onChange(path ? photos.map((p, i) => (i === index ? { ...p, path } : p)) : photos.filter((_, i) => i !== index))}
          />
          {index > 0 && (
            <Button size="xs" variant="subtle" className="self-start" onClick={() => onChange([photo, ...photos.filter((_, i) => i !== index)])}>
              {c.makeCover}
            </Button>
          )}
        </div>
      ))}
      {photos.length < max && (
        <ImageUpload
          key={photos.length}
          businessId={businessId}
          folder="catalog"
          aspect="aspect-square"
          label={c.addPhoto}
          value={null}
          onChange={(path) => path && onChange([...photos, { path, alt: null }])}
        />
      )}
    </div>
  )
}
