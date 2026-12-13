/**
 * Where uploads go in the business-media bucket, and who may put them there. Pure, so the rules
 * are tested and shared by the upload action and anything that validates stored paths.
 */
import type { Permission } from '@/lib/rbac'

/** Upload areas: <businessId>/<folder>/<random>.<ext>. Add one here (with its permission) to allow it. */
export const MEDIA_FOLDERS = {
  brand: 'website:write',
  site: 'website:write',
  gallery: 'website:write',
  catalog: 'catalog:write',
  staff: 'staff:write',
} as const satisfies Record<string, Permission>
export type MediaFolder = keyof typeof MEDIA_FOLDERS

export const MEDIA_MAX_BYTES = 10 * 1024 * 1024
export const MEDIA_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/avif', 'image/gif', 'image/svg+xml'] as const

const EXT_BY_TYPE: Record<(typeof MEDIA_TYPES)[number], string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/avif': 'avif',
  'image/gif': 'gif',
  'image/svg+xml': 'svg',
}

export function isMediaFolder(value: unknown): value is MediaFolder {
  return typeof value === 'string' && Object.hasOwn(MEDIA_FOLDERS, value)
}

export function isMediaType(value: unknown): value is (typeof MEDIA_TYPES)[number] {
  return typeof value === 'string' && (MEDIA_TYPES as readonly string[]).includes(value)
}

/** A new, unguessable object path; the extension follows the content type, not the file name. */
export function newMediaPath(businessId: string, folder: MediaFolder, contentType: (typeof MEDIA_TYPES)[number], id: string = crypto.randomUUID()): string {
  return `${businessId}/${folder}/${id}.${EXT_BY_TYPE[contentType]}`
}

/** True when a stored path belongs to `businessId` (images can't be borrowed across businesses). */
export function isOwnMediaPath(businessId: string, path: string): boolean {
  return path.startsWith(`${businessId}/`) && !path.includes('..')
}
