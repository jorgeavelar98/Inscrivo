'use client'

import { useRef, useState } from 'react'
import { createClient } from '@/lib/supabase/browser'
import { MEDIA_BUCKET, mediaUrl } from '@/lib/media'
import { createMediaUpload } from '@/lib/media/actions'
import { MEDIA_MAX_BYTES, isMediaType, type MediaFolder } from '@/lib/media/paths'
import { useMessages } from '@/lib/i18n/provider'
import { Button } from '@/components/ui/Button'
import { Icon } from '@/components/ui/Icon'
import { cx } from '@/components/ui/cx'

/**
 * Uploads one image to Storage under business-media/<businessId>/<folder>/ and reports the stored
 * path. The server issues a signed upload URL after checking the folder's permission
 * (createMediaUpload), then the browser sends the file straight to Storage. Reused for logos,
 * banners, gallery and catalog photos.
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
  folder: MediaFolder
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
    if (!isMediaType(file.type) || file.size > MEDIA_MAX_BYTES) {
      setError(m.errors.invalid)
      return
    }
    setBusy(true)
    try {
      const signed = await createMediaUpload({ businessId, folder, contentType: file.type, size: file.size })
      if (!signed.ok) {
        setError(m.errors[signed.error])
        return
      }
      const { error: uploadError } = await createClient()
        .storage.from(MEDIA_BUCKET)
        .uploadToSignedUrl(signed.data.path, signed.data.token, file, { contentType: file.type, cacheControl: '31536000' })
      if (uploadError) setError(m.errors.unknown)
      else onChange(signed.data.path)
    } catch {
      setError(m.errors.unknown)
    } finally {
      setBusy(false)
    }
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
