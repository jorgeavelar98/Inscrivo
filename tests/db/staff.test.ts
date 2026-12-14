import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { SEED, adminClient, anonClient, userClient } from './local'

/**
 * Staff hours and order against the local stack (seed business "test-nails"): save_staff_hours
 * swaps only that person's rows, refuses a staff member of another business, and does nothing for
 * outsiders; reorder_staff only touches the business's own rows.
 */
describe('staff hours', () => {
  const admin = adminClient()
  let staffId = ''
  let secondId = ''

  const staffRows = async (id: string) => {
    const { data } = await admin.from('schedules').select('weekday, start_time, end_time').eq('staff_id', id).order('weekday').order('start_time')
    return data ?? []
  }
  const businessRowCount = async () => {
    const { count } = await admin.from('schedules').select('id', { count: 'exact', head: true }).eq('business_id', SEED.businessId).is('staff_id', null)
    return count
  }

  beforeAll(async () => {
    const { data: staff } = await admin.from('staff').select('id').eq('business_id', SEED.businessId).order('sort').limit(1).single()
    staffId = staff!.id
    const { data: second } = await admin.from('staff').insert({ business_id: SEED.businessId, name: 'staff.test', sort: 5 }).select('id').single()
    secondId = second!.id
  })

  afterAll(async () => {
    await admin.from('schedules').delete().eq('staff_id', staffId)
    await admin.from('staff').delete().eq('id', secondId)
    await admin.from('staff').update({ sort: 0 }).eq('id', staffId)
  })

  it('lets an editor set and clear one person’s week, leaving the business hours alone', async () => {
    const { client } = await userClient(SEED.ownerEmail)
    const businessBefore = await businessRowCount()
    const rows = [
      { weekday: 2, start: '10:00', end: '13:00' },
      { weekday: 2, start: '14:00', end: '18:00' },
    ]
    const { data, error } = await client.rpc('save_staff_hours', { p_business_id: SEED.businessId, p_staff_id: staffId, p_rows: rows })
    expect(error).toBeNull()
    expect(data).toBe(2)
    expect(await staffRows(staffId)).toEqual([
      { weekday: 2, start_time: '10:00:00', end_time: '13:00:00' },
      { weekday: 2, start_time: '14:00:00', end_time: '18:00:00' },
    ])
    expect(await businessRowCount()).toBe(businessBefore)

    // Empty = back to the business's hours
    const cleared = await client.rpc('save_staff_hours', { p_business_id: SEED.businessId, p_staff_id: staffId, p_rows: [] })
    expect(cleared.error).toBeNull()
    expect(await staffRows(staffId)).toEqual([])
  })

  it('refuses a staff member who is not in the business', async () => {
    const { client } = await userClient(SEED.ownerEmail)
    const { error } = await client.rpc('save_staff_hours', {
      p_business_id: SEED.businessId,
      p_staff_id: '00000000-0000-4000-8000-000000000000',
      p_rows: [{ weekday: 1, start: '09:00', end: '10:00' }],
    })
    expect(error?.code).toBe('P0002')
  })

  it('rolls back an invalid week', async () => {
    const { client } = await userClient(SEED.ownerEmail)
    await client.rpc('save_staff_hours', { p_business_id: SEED.businessId, p_staff_id: staffId, p_rows: [{ weekday: 3, start: '09:00', end: '12:00' }] })
    const { error } = await client.rpc('save_staff_hours', {
      p_business_id: SEED.businessId,
      p_staff_id: staffId,
      p_rows: [{ weekday: 4, start: '09:00', end: '12:00' }, { weekday: 5, start: '12:00', end: '09:00' }],
    })
    expect(error).not.toBeNull()
    expect(await staffRows(staffId)).toEqual([{ weekday: 3, start_time: '09:00:00', end_time: '12:00:00' }])
  })

  it('changes nothing for outsiders or visitors', async () => {
    const before = await staffRows(staffId)
    const { client } = await userClient('outsider@example.com')
    // An outsider can't even see the staff row through RLS when inactive; an active one is public,
    // so the function runs, deletes nothing (RLS) and the insert is refused
    const { error } = await client.rpc('save_staff_hours', { p_business_id: SEED.businessId, p_staff_id: staffId, p_rows: [{ weekday: 0, start: '01:00', end: '02:00' }] })
    expect(error).not.toBeNull()
    await client.rpc('save_staff_hours', { p_business_id: SEED.businessId, p_staff_id: staffId, p_rows: [] })
    expect(await staffRows(staffId)).toEqual(before)
    const anon = await anonClient().rpc('save_staff_hours', { p_business_id: SEED.businessId, p_staff_id: staffId, p_rows: [] })
    expect(anon.error).not.toBeNull()
  })

  it('reorders the business’s own staff for editors only', async () => {
    const outsider = (await userClient('outsider@example.com')).client
    const none = await outsider.rpc('reorder_staff', { p_business_id: SEED.businessId, p_ids: [secondId, staffId] })
    expect(none.data ?? 0).toBe(0)

    const { client } = await userClient(SEED.ownerEmail)
    const { error } = await client.rpc('reorder_staff', { p_business_id: SEED.businessId, p_ids: [secondId, staffId] })
    expect(error).toBeNull()
    const { data } = await admin.from('staff').select('id, sort').in('id', [staffId, secondId])
    expect(Object.fromEntries((data ?? []).map((r) => [r.id, r.sort]))).toEqual({ [secondId]: 0, [staffId]: 1 })
  })
})
