import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { SEED, adminClient, anonClient, userClient } from './local'

/**
 * Opening hours and closures against the local stack (seed business "test-nails"):
 * save_business_hours swaps only the business's own rows, accepts midnight as an end, and does
 * nothing for outsiders; closures (time_off) are members-only.
 */
describe('business hours', () => {
  const admin = adminClient()
  type Row = { weekday: number; start_time: string; end_time: string }
  let original: Row[] = []
  let staffId = ''

  const businessRows = async () => {
    const { data } = await admin
      .from('schedules')
      .select('weekday, start_time, end_time')
      .eq('business_id', SEED.businessId)
      .is('staff_id', null)
      .order('weekday')
      .order('start_time')
    return data ?? []
  }

  beforeAll(async () => {
    original = await businessRows()
    const { data: staff } = await admin.from('staff').select('id').eq('business_id', SEED.businessId).limit(1).single()
    staffId = staff!.id
    await admin.from('schedules').insert({ business_id: SEED.businessId, staff_id: staffId, weekday: 2, start_time: '10:00', end_time: '14:00' })
  })

  afterAll(async () => {
    await admin.from('schedules').delete().eq('business_id', SEED.businessId).eq('staff_id', staffId)
    await admin.rpc('save_business_hours', {
      p_business_id: SEED.businessId,
      p_rows: original.map((r) => ({ weekday: r.weekday, start: r.start_time, end: r.end_time })),
    })
    await admin.from('time_off').delete().eq('business_id', SEED.businessId).eq('reason', 'hours.test')
  })

  it('lets an editor replace the week, keeping staff schedules', async () => {
    const { client } = await userClient(SEED.ownerEmail)
    const rows = [
      { weekday: 1, start: '09:00', end: '12:00' },
      { weekday: 1, start: '13:00', end: '17:00' },
      { weekday: 5, start: '18:00', end: '24:00' },
    ]
    const { data, error } = await client.rpc('save_business_hours', { p_business_id: SEED.businessId, p_rows: rows })
    expect(error).toBeNull()
    expect(data).toBe(3)
    expect(await businessRows()).toEqual([
      { weekday: 1, start_time: '09:00:00', end_time: '12:00:00' },
      { weekday: 1, start_time: '13:00:00', end_time: '17:00:00' },
      { weekday: 5, start_time: '18:00:00', end_time: '24:00:00' },
    ])
    const { count } = await admin.from('schedules').select('id', { count: 'exact', head: true }).eq('staff_id', staffId)
    expect(count).toBe(1)
  })

  it('rolls back the whole save when a row is invalid', async () => {
    const { client } = await userClient(SEED.ownerEmail)
    const before = await businessRows()
    const { error } = await client.rpc('save_business_hours', {
      p_business_id: SEED.businessId,
      p_rows: [{ weekday: 2, start: '09:00', end: '17:00' }, { weekday: 3, start: '17:00', end: '09:00' }],
    })
    expect(error).not.toBeNull()
    expect(await businessRows()).toEqual(before)
  })

  it('changes nothing for outsiders or visitors', async () => {
    const before = await businessRows()
    const { client } = await userClient('outsider@example.com')
    const { error } = await client.rpc('save_business_hours', { p_business_id: SEED.businessId, p_rows: [{ weekday: 0, start: '01:00', end: '02:00' }] })
    expect(error).not.toBeNull()
    const emptied = await client.rpc('save_business_hours', { p_business_id: SEED.businessId, p_rows: [] })
    expect(emptied.data).toBe(0)
    const anon = await anonClient().rpc('save_business_hours', { p_business_id: SEED.businessId, p_rows: [] })
    expect(anon.error).not.toBeNull()
    expect(await businessRows()).toEqual(before)
  })

  it('lets editors add closures that only members can read', async () => {
    const { client } = await userClient(SEED.ownerEmail)
    const { error } = await client
      .from('time_off')
      .insert({ business_id: SEED.businessId, starts_at: '2030-12-24T08:00:00Z', ends_at: '2030-12-26T08:00:00Z', reason: 'hours.test' })
    expect(error).toBeNull()
    const { data: own } = await client.from('time_off').select('id').eq('reason', 'hours.test')
    expect(own).toHaveLength(1)
    const { data: visitor } = await anonClient().from('time_off').select('id').eq('business_id', SEED.businessId)
    expect(visitor).toEqual([])
    const { client: outsider } = await userClient('outsider@example.com')
    const { count } = await outsider.from('time_off').delete({ count: 'exact' }).eq('reason', 'hours.test')
    expect(count).toBe(0)
  })
})
