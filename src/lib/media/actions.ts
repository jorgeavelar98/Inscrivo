'use server'

import { z } from 'zod'
import { requireBusinessAccess } from '@/lib/auth/access'
import { parseInput, runAction } from '@/lib/actions'
import { MEDIA_BUCKET } from './index'
import { MEDIA_FOLDERS, MEDIA_MAX_BYTES, MEDIA_TYPES, newMediaPath, type MediaFolder } from './paths'

const uploadSchema = z.object({
  businessId: z.string().uuid(),
  folder: z.enum(Object.keys(MEDIA_FOLDERS) as [MediaFolder, ...MediaFolder[]]),
  contentType: z.enum(MEDIA_TYPES),
  size: z.number().int().positive().max(MEDIA_MAX_BYTES),
})

/**
 * Step one of an image upload: checks the folder's permission and returns a one-time signed URL
 * for a fresh path, which the browser then uploads to directly (no file passes through the
 * server). Signed with `ctx.db`, so members are still held to Storage RLS, and operators can
 * upload in support mode. The stored path is only used once the form that asked for it is saved.
 */
export async function createMediaUpload(input: unknown) {
  return runAction(async () => {
    const { businessId, folder, contentType } = parseInput(uploadSchema, input)
    const ctx = await requireBusinessAccess(businessId, { feature: MEDIA_FOLDERS[folder] })
    const path = newMediaPath(businessId, folder, contentType)
    const { data, error } = await ctx.db.storage.from(MEDIA_BUCKET).createSignedUploadUrl(path)
    if (error || !data) throw new Error(`signed upload: ${error?.message ?? 'no data'}`)
    return { path: data.path, token: data.token }
  })
}
