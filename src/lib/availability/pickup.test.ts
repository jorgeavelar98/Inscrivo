import { describe, expect, it } from 'vitest'
import { computePickupOptions, ordersUsed, usedKey, type PickupAvailabilityInput } from './pickup'

const TZ = 'America/Los_Angeles'
const base: PickupAvailabilityInput = {
  timezone: TZ,
  now: new Date('2027-03-08T16:00:00Z'), // Mon 08:00
  from: '2027-03-08',
  to: '2027-03-14',
  leadTimeMin: 48 * 60,
  maxDaysAhead: 30,
  windows: [
    { id: 'sat-am', weekday: 6, start: '10:00', end: '12:00', capacity: 10 },
    { id: 'tue-pm', weekday: 2, start: '16:00', end: '18:00', capacity: null },
  ],
  closures: [],
  used: {},
  quantity: 1,
  weekdays: null,
}

describe('computePickupOptions', () => {
  it('honors the lead time', () => {
    // Tuesday 16:00 is only 32h away; Saturday qualifies
    expect(computePickupOptions(base).map((o) => o.windowId)).toEqual(['sat-am'])
    expect(computePickupOptions({ ...base, leadTimeMin: 60 }).map((o) => o.windowId)).toEqual(['tue-pm', 'sat-am'])
  })

  it('reports remaining capacity and hides full windows', () => {
    const used = { [usedKey('sat-am', '2027-03-13')]: 7 }
    expect(computePickupOptions({ ...base, used })[0].remaining).toBe(3)
    expect(computePickupOptions({ ...base, used, quantity: 4 })).toEqual([])
  })

  it('skips closed days and unavailable weekdays', () => {
    const closures = [{ start: new Date('2027-03-13T08:00:00Z'), end: new Date('2027-03-14T08:00:00Z') }]
    expect(computePickupOptions({ ...base, closures })).toEqual([])
    expect(computePickupOptions({ ...base, leadTimeMin: 60, weekdays: [2] }).map((o) => o.windowId)).toEqual(['tue-pm'])
  })

  it('gives instants in UTC', () => {
    expect(computePickupOptions(base)[0]).toMatchObject({ date: '2027-03-13', start: '2027-03-13T18:00:00.000Z', end: '2027-03-13T20:00:00.000Z' })
  })
})

describe('ordersUsed', () => {
  const now = new Date('2027-03-08T16:00:00Z')
  it('counts orders (not units) the way create_booking does', () => {
    const row = (status: string, holdExpiresAt: string | null = null, pickupWindowId: string | null = 'sat-am') => ({ pickupWindowId, localDate: '2027-03-13', status, holdExpiresAt })
    const used = ordersUsed(
      [
        row('pending'), row('confirmed'), row('ready'), row('completed'),
        row('awaiting_payment', '2027-03-08T16:10:00Z'),
        row('awaiting_payment', '2027-03-08T15:59:00Z'),
        row('canceled'), row('declined'), row('expired'),
        row('confirmed', null, null),
      ],
      now,
    )
    expect(used).toEqual({ [usedKey('sat-am', '2027-03-13')]: 5 })
  })
})
