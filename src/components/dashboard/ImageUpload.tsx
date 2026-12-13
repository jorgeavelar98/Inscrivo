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
 * Uploads images to Storage under business-media/<businessId>/<folder>/. The server issues a
 * signed upload URL after checking the folder's permission (createMediaUpload), then the browser
 * sends the file straight to Storage. `upload` resolves to the stored path, or null after setting
 * `error`. Several uploads may run at once (`busy` counts them).
 */
export function useMediaUpload(businessId: string, folder: MediaFolder) {
  const m = useMessages()
  const [busy, setBusy] = useState(0)
  const [error, setError] = useState<string | null>(null)

  async function upload(file: File): Promise<string | null> {
    setError(null)
    if (!isMediaType(file.type) || file.size > MEDIA_MAX_BYTES) {
      setError(m.errors.invalid)
      return null
    }
    setBusy((n) => n + 1)
    try {
      const signed = await createMediaUpload({ businessId, folder, contentType: file.type, size: file.size })
      if (!signed.ok) {
        setError(m.errors[signed.error])
        return null
      }
      const { error: uploadError } = await createClient()
        .storage.from(MEDIA_BUCKET)
        .uploadToSignedUrl(signed.data.path, signed.data.token, file, { contentType: file.type, cacheControl: '31536000' })
      if (uploadError) {
        setError(m.errors.unknown)
        return null
      }
      return signed.data.path
    } catch {
      setError(m.errors.unknown)
      return null
    } finally {
      setBusy((n) => n - 1)
    }
  }

  return { upload, busy: busy > 0, error }
}

/**
 * One image field: preview, upload, change and remove, reporting the stored path. Reused for
 * logos, banners, badges, before/after and catalog photos.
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
  const { upload: send, busy, error } = useMediaUpload(businessId, folder)
  const url = mediaUrl(value)

  async function upload(file: File) {
    const path = await send(file)
    if (path) onChange(path)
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
      <div className="mt-2 flex flex-wrap gap-2">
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
