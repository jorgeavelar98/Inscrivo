import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { SEED, adminClient, anonClient, userClient } from './local'

/**
 * Catalog RLS and the reorder RPCs against the local stack (seed business "test-nails"):
 * visitors see only active, unarchived items; members see everything; editors can write and
 * reorder; outsiders can do neither, even through the security-invoker RPCs.
 */
describe('catalog access', () => {
  const admin = adminClient()
  let categoryIds: string[] = []
  let archivedId = ''

  beforeAll(async () => {
    const { data: cats } = await admin.from('catalog_categories').select('id').eq('business_id', SEED.businessId).order('sort')
    categoryIds = (cats ?? []).map((c) => c.id)
    const { data: item, error } = await admin
      .from('catalog_items')
      .insert({ business_id: SEED.businessId, slug: `archived-${Date.now()}`, name: 'Archived thing', booking_mode: 'display_only', price_type: 'quote', archived_at: new Date().toISOString() })
      .select('id')
      .single()
    if (error) throw error
    archivedId = item.id
  })

  afterAll(async () => {
    await admin.from('catalog_items').delete().eq('id', archivedId)
    await admin.rpc('reorder_catalog_categories', { p_business_id: SEED.businessId, p_ids: categoryIds })
  })

  it('shows visitors only active, unarchived items', async () => {
    const { data } = await anonClient().from('catalog_items').select('id, is_active, archived_at, is_visible').eq('business_id', SEED.businessId)
    expect(data?.length).toBeGreaterThan(0)
    expect(data?.every((i) => i.is_active && i.archived_at === null)).toBe(true)
    // Hidden (unlisted) items stay readable: direct links and booking still need them
    expect(data?.some((i) => !i.is_visible)).toBe(true)
  })

  it('shows members archived items too', async () => {
    const { client } = await userClient(SEED.ownerEmail)
    const { data } = await client.from('catalog_items').select('id').eq('id', archivedId)
    expect(data).toHaveLength(1)
  })

  it('lets editors reorder categories in one call', async () => {
    const { client } = await userClient(SEED.ownerEmail)
    const reversed = [...categoryIds].reverse()
    const { data, error } = await client.rpc('reorder_catalog_categories', { p_business_id: SEED.businessId, p_ids: reversed })
    expect(error).toBeNull()
    expect(data).toBe(categoryIds.length)
    const { data: after } = await admin.from('catalog_categories').select('id').eq('business_id', SEED.businessId).order('sort')
    expect(after?.map((c) => c.id)).toEqual(reversed)
  })

  it('stops outsiders from writing or reordering', async () => {
    const { client } = await userClient('outsider@example.com')
    const { data: changed } = await client.rpc('reorder_catalog_categories', { p_business_id: SEED.businessId, p_ids: categoryIds })
    expect(changed).toBe(0)
    const { count } = await client.from('catalog_items').update({ name: 'Hacked' }, { count: 'exact' }).eq('business_id', SEED.businessId)
    expect(count).toBe(0)
    const { error } = await client.from('catalog_categories').insert({ business_id: SEED.businessId, name: 'Nope' })
    expect(error).not.toBeNull()
    const { data: archived } = await client.from('catalog_items').select('id').eq('id', archivedId)
    expect(archived).toHaveLength(0)
  })

  it('keeps anonymous visitors away from the reorder RPCs', async () => {
    const { error } = await anonClient().rpc('reorder_catalog_items', { p_business_id: SEED.businessId, p_ids: [] })
    expect(error).not.toBeNull()
  })

  it('keeps option templates members-only', async () => {
    const { data } = await anonClient().from('option_group_templates').select('id').eq('business_id', SEED.businessId)
    expect(data ?? []).toHaveLength(0)
    const { client } = await userClient(SEED.ownerEmail)
    const { data: mine } = await client.from('option_group_templates').select('id').eq('business_id', SEED.businessId)
    expect(mine?.length).toBeGreaterThan(0)
  })
})
