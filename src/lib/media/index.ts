/**
 * Public URLs for files in the business-media bucket. Paths are stored relative to the bucket
 * (<business_id>/<area>/<file>) so the Supabase host can change without touching data.
 */
export const MEDIA_BUCKET = 'business-media'

export function mediaUrl(path: string | null | undefined): string | null {
  if (!path) return null
  if (/^https?:\/\//.test(path)) return path
  return `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/${MEDIA_BUCKET}/${path}`
}
