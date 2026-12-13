import { describe, expect, it, afterAll } from 'vitest'
import { SEED, adminClient, userClient } from './local'

/**
 * Signed image uploads (src/lib/media/actions.ts): a member's session can sign an upload into its
 * own business's folder and the file lands there; an outsider's session can't sign one.
 */
const BUCKET = 'business-media'
const PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII='), (c) => c.charCodeAt(0))

describe('signed media uploads', () => {
  const path = `${SEED.businessId}/brand/test-${Date.now()}.png`

  afterAll(async () => {
    await adminClient().storage.from(BUCKET).remove([path])
  })

  it('lets an editor sign and complete an upload in their business folder', async () => {
    const { client } = await userClient(SEED.ownerEmail)
    const { data, error } = await client.storage.from(BUCKET).createSignedUploadUrl(path)
    expect(error).toBeNull()
    const upload = await client.storage.from(BUCKET).uploadToSignedUrl(data!.path, data!.token, PNG, { contentType: 'image/png' })
    expect(upload.error).toBeNull()
    const { data: listed } = await adminClient().storage.from(BUCKET).list(`${SEED.businessId}/brand`, { search: path.split('/').pop() })
    expect(listed).toHaveLength(1)
  })

  it('lets an editor remove a file in their business folder, and not someone else’s', async () => {
    const own = `${SEED.businessId}/gallery/remove-${Date.now()}.png`
    const otherBusiness = '99999999-9999-4999-8999-999999999999'
    const foreign = `${otherBusiness}/gallery/keep-${Date.now()}.png`
    const admin = adminClient()
    for (const p of [own, foreign]) expect((await admin.storage.from(BUCKET).upload(p, PNG, { contentType: 'image/png' })).error).toBeNull()

    const { client } = await userClient(SEED.ownerEmail)
    const removed = await client.storage.from(BUCKET).remove([own, foreign])
    expect(removed.error).toBeNull()
    expect(removed.data?.map((o) => o.name)).toEqual([own])

    const exists = async (p: string) => ((await admin.storage.from(BUCKET).list(p.split('/').slice(0, 2).join('/'), { search: p.split('/').pop() })).data ?? []).length
    expect(await exists(own)).toBe(0)
    expect(await exists(foreign)).toBe(1)
    await admin.storage.from(BUCKET).remove([foreign])
  })

  it('refuses to sign uploads for someone else’s business', async () => {
    const { client } = await userClient('media-outsider@example.com')
    const { error } = await client.storage.from(BUCKET).createSignedUploadUrl(`${SEED.businessId}/brand/nope-${Date.now()}.png`)
    expect(error).not.toBeNull()
  })
})
