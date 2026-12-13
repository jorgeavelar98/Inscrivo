/**
 * Where legacy files go. InscrivoSites kept one public bucket per client slug, with filenames in
 * the config; Preordy kept full public URLs into storefront-assets/<vendor_id>/ and
 * order-attachments/<vendor_id>/. The platform keeps one public bucket keyed by business
 * (business-media/<business_id>/...) and a private one for customer uploads (booking-uploads).
 */

export const SOURCE_BUCKETS = { storefront: 'storefront-assets', attachments: 'order-attachments' } as const
export const TARGET_BUCKETS = { media: 'business-media', uploads: 'booking-uploads' } as const

/** File types each target bucket accepts (its allowed_mime_types, by extension; migration 20261212000500) */
const ACCEPTED: Record<string, RegExp> = {
  [TARGET_BUCKETS.media]: /\.(jpe?g|png|webp|gif|avif|svg)$/i,
  [TARGET_BUCKETS.uploads]: /\.(jpe?g|png|webp|heic|pdf)$/i,
}

/** Whether the destination bucket accepts this file (old buckets also held e.g. JSON map data). */
export function acceptedBy(target: StorageRef): boolean {
  return ACCEPTED[target.bucket]?.test(target.path) ?? false
}

export interface MediaContext {
  businessId: string
  /** InscrivoSites client slug = its bucket name */
  clientSlug?: string | null
  vendorId?: string | null
}

export interface StorageRef {
  bucket: string
  path: string
}

export interface MediaCopy {
  from: StorageRef
  to: StorageRef
}

/** "https://x.supabase.co/storage/v1/object/public/<bucket>/<path>?v=1" -> { bucket, path } */
export function parseStorageUrl(url: string): StorageRef | null {
  const m = url.match(/\/storage\/v1\/object\/(?:public|sign|authenticated)\/([^/?#]+)\/([^?#]+)/)
  return m ? { bucket: decodeURIComponent(m[1]), path: decodeURIComponent(m[2]) } : null
}

/** The new home of a file in a legacy bucket, or null when it isn't this business's file. */
export function destinationFor(source: StorageRef, ctx: MediaContext): StorageRef | null {
  const { businessId: id } = ctx
  if (ctx.clientSlug && source.bucket === ctx.clientSlug) return { bucket: TARGET_BUCKETS.media, path: `${id}/site/${source.path}` }
  if (ctx.vendorId && source.path.startsWith(`${ctx.vendorId}/`)) {
    const rest = source.path.slice(ctx.vendorId.length + 1)
    if (source.bucket === SOURCE_BUCKETS.storefront) return { bucket: TARGET_BUCKETS.media, path: `${id}/storefront/${rest}` }
    if (source.bucket === SOURCE_BUCKETS.attachments) return { bucket: TARGET_BUCKETS.uploads, path: `${id}/legacy/${rest}` }
  }
  return null
}

/**
 * A stored image value (InscrivoSites filename or Preordy URL) as a path in the new buckets.
 * External URLs (not our storage) are kept as they are; mediaUrl() serves absolute URLs too.
 */
export function rewriteMedia(value: unknown, ctx: MediaContext): string | null {
  if (typeof value !== 'string' || !value.trim()) return null
  const v = value.trim()
  if (/^https?:\/\//i.test(v)) {
    const ref = parseStorageUrl(v)
    const dest = ref && destinationFor(ref, ctx)
    return dest ? dest.path : v
  }
  if (ctx.clientSlug && !v.includes('/')) return `${ctx.businessId}/site/${v}`
  return null
}

/**
 * Every file of this business in the legacy buckets, with where it goes. Files the destination
 * bucket would reject (not images or PDFs) are returned in `skipped` instead.
 */
export function planCopies(bucketFiles: Record<string, string[]>, ctx: MediaContext): { copies: MediaCopy[]; skipped: StorageRef[] } {
  const copies: MediaCopy[] = []
  const skipped: StorageRef[] = []
  const sources: [string, string[]][] = [
    ...(ctx.clientSlug ? [[ctx.clientSlug, bucketFiles[ctx.clientSlug] ?? []] as [string, string[]]] : []),
    ...(ctx.vendorId
      ? [SOURCE_BUCKETS.storefront, SOURCE_BUCKETS.attachments].map(
          (b) => [b, (bucketFiles[b] ?? []).filter((p) => p.startsWith(`${ctx.vendorId}/`))] as [string, string[]],
        )
      : []),
  ]
  for (const [bucket, paths] of sources) {
    for (const path of paths) {
      const to = destinationFor({ bucket, path }, ctx)
      if (!to) continue
      if (acceptedBy(to)) copies.push({ from: { bucket, path }, to })
      else skipped.push({ bucket, path })
    }
  }
  return { copies, skipped }
}
