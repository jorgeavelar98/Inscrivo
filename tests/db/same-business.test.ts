import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { SEED, adminClient, userClient } from './local'

/**
 * Cross-business links (migration 20261212000800): an editor of the seed business can't point its
 * rows at another business's staff, items or categories. Deleting a category keeps its option
 * templates.
 */
describe('same-business references', () => {
  const admin = adminClient()
  const otherId = crypto.randomUUID()
  let otherItemId = ''
  let otherCategoryId = ''
  let ownStaffId = ''

  beforeAll(async () => {
    const { error } = await admin.from('businesses').insert({ id: otherId, slug: `other-${Date.now()}`, name: 'Other', vertical: 'beauty', timezone: 'America/Los_Angeles' })
    if (error) throw error
    const { data: category } = await admin.from('catalog_categories').insert({ business_id: otherId, name: 'Theirs' }).select('id').single()
    otherCategoryId = category!.id
    const { data: item } = await admin
      .from('catalog_items')
      .insert({ business_id: otherId, slug: 'theirs', name: 'Their service', booking_mode: 'appointment', price_type: 'quote', duration_min: 30 })
      .select('id')
      .single()
    otherItemId = item!.id
    const { data: staff } = await admin.from('staff').select('id').eq('business_id', SEED.businessId).limit(1).single()
    ownStaffId = staff!.id
  })

  afterAll(async () => {
    await admin.from('businesses').delete().eq('id', otherId)
  })

  it("rejects links to another business's rows", async () => {
    const { client } = await userClient(SEED.ownerEmail)
    const service = await client.from('staff_services').insert({ business_id: SEED.businessId, staff_id: ownStaffId, item_id: otherItemId })
    expect(service.error).not.toBeNull()
    const item = await client
      .from('catalog_items')
      .insert({ business_id: SEED.businessId, slug: `x-${Date.now()}`, name: 'X', booking_mode: 'display_only', price_type: 'quote', category_id: otherCategoryId })
    expect(item.error).not.toBeNull()
    // Even the service role can't create them
    const { data: otherStaff } = await admin.from('staff').insert({ business_id: otherId, name: 'Them' }).select('id').single()
    const hours = await admin.from('schedules').insert({ business_id: SEED.businessId, staff_id: otherStaff!.id, weekday: 1, start_time: '09:00', end_time: '17:00' })
    expect(hours.error).not.toBeNull()
  })

  it('keeps option templates when their category is deleted', async () => {
    const { data: category } = await admin.from('catalog_categories').insert({ business_id: SEED.businessId, name: 'Temporary' }).select('id').single()
    const { data: template } = await admin
      .from('option_group_templates')
      .insert({ business_id: SEED.businessId, category_id: category!.id, definition: { id: 'g1', name: 'Size', options: [] } })
      .select('id')
      .single()
    const { client } = await userClient(SEED.ownerEmail)
    const { error } = await client.from('catalog_categories').delete().eq('id', category!.id)
    expect(error).toBeNull()
    const { data: kept } = await admin.from('option_group_templates').select('category_id').eq('id', template!.id).single()
    expect(kept).toEqual({ category_id: null })
    await admin.from('option_group_templates').delete().eq('id', template!.id)
  })
})
