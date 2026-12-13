'use client'

import { useRef, useState } from 'react'
import { createClient } from '@/lib/supabase/browser'
import { MEDIA_BUCKET, mediaUrl } from '@/lib/media'
import { useMessages } from '@/lib/i18n/provider'
import { Button } from '@/components/ui/Button'
import { Icon } from '@/components/ui/Icon'
import { cx } from '@/components/ui/cx'

const MAX_BYTES = 10 * 1024 * 1024

/**
 * Uploads one image straight to Storage under business-media/<businessId>/<folder>/, where RLS
 * lets business editors write, and reports the stored path. Reused for logos, banners, gallery
 * and catalog photos.
 */
export function ImageUpload({
  businessId,
  folder,
  value,
  onChange,
  aspect = 'aspect-video',
  fit = 'cover',
  label,
}: {
  businessId: string
  folder: string
  value: string | null
  onChange: (path: string | null) => void
  aspect?: string
  fit?: 'cover' | 'contain'
  label: string
}) {
  const m = useMessages()
  const input = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const url = mediaUrl(value)

  async function upload(file: File) {
    setError(null)
    if (!file.type.startsWith('image/') || file.size > MAX_BYTES) {
      setError(m.errors.invalid)
      return
    }
    setBusy(true)
    const ext = (file.name.split('.').pop() ?? 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '')
    const path = `${businessId}/${folder}/${crypto.randomUUID()}.${ext}`
    const { error: uploadError } = await createClient().storage.from(MEDIA_BUCKET).upload(path, file, { contentType: file.type, cacheControl: '31536000' })
    setBusy(false)
    if (uploadError) setError(m.errors.unknown)
    else onChange(path)
  }

  return (
    <div>
      <div className={cx('relative overflow-hidden rounded-xl border border-dashed border-border bg-surface', aspect)}>
        {url ? (
          // eslint-disable-next-line @next/next/no-img-element -- user uploads of unknown size; previews only
          <img src={url} alt={label} className={cx('h-full w-full', fit === 'cover' ? 'object-cover' : 'object-contain p-4')} />
        ) : (
          <button type="button" onClick={() => input.current?.click()} className="flex h-full w-full flex-col items-center justify-center gap-2 text-sm text-muted hover:text-primary">
            <Icon name="image" className="h-6 w-6" />
            {m.common.upload}
          </button>
        )}
        {busy && <div className="absolute inset-0 flex items-center justify-center bg-white/70 text-sm font-medium">{m.common.uploading}</div>}
      </div>
      <input
        ref={input}
        type="file"
        accept="image/*"
        className="sr-only"
        aria-label={label}
        onChange={(e) => {
          const file = e.target.files?.[0]
          if (file) void upload(file)
          e.target.value = ''
        }}
      />
      <div className="mt-2 flex gap-2">
        {url && (
          <>
            <Button size="xs" variant="secondary" onClick={() => input.current?.click()} disabled={busy}>{m.common.change}</Button>
            <Button size="xs" variant="subtle" onClick={() => onChange(null)} disabled={busy}>{m.common.remove}</Button>
          </>
        )}
      </div>
      {error && <p className="mt-1 text-xs font-medium text-danger">{error}</p>}
    </div>
  )
}
