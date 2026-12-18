import { describe, expect, it } from 'vitest'
import { ALL_CARDS, NO_CARDS } from '@/lib/payments/owed'
import { accountSections, type AccountRow } from './account-list'

const NOW = new Date('2027-03-10T12:00:00.000Z')
const row = (id: string, startsAt: string, overrides: Partial<AccountRow> = {}): AccountRow => ({
  id, type: 'appointment', reference: id.toUpperCase(), status: 'confirmed', startsAt, endsAt: new Date(new Date(startsAt).getTime() + 3_600_000).toISOString(),
  title: 'Gel', payment: null, isEstimate: false, ...overrides,
})

describe('accountSections', () => {
  it('lists what is coming soonest first, and the rest latest first', () => {
    const { upcoming, past } = accountSections([
      row('later', '2027-03-20T17:00:00.000Z'),
      row('soon', '2027-03-11T17:00:00.000Z', { status: 'pending' }),
      row('old', '2027-02-01T17:00:00.000Z', { status: 'completed' }),
      row('canceled', '2027-03-15T17:00:00.000Z', { status: 'canceled' }),
      row('older', '2027-01-01T17:00:00.000Z'),
    ], NO_CARDS, NOW)
    expect(upcoming.map((r) => r.id)).toEqual(['soon', 'later'])
    // Canceled ahead of time, and one whose time passed without being marked
    expect(past.map((r) => r.id)).toEqual(['canceled', 'old', 'older'])
  })

  it('keeps a visit that is happening now upcoming, and leaves out holds that ran out', () => {
    const { upcoming, past } = accountSections([
      row('now', '2027-03-10T11:30:00.000Z'),
      row('lapsed', '2027-03-12T17:00:00.000Z', { status: 'expired' }),
    ], NO_CARDS, NOW)
    expect(upcoming.map((r) => r.id)).toEqual(['now'])
    expect(past).toEqual([])
  })

  it('offers card payment by the one card rule', () => {
    const owed = { depositCents: 2000, depositStatus: 'awaiting', method: null, paidCents: 0 } as unknown as AccountRow['payment']
    const [later] = accountSections([row('a', '2027-03-20T17:00:00.000Z', { payment: owed })], ALL_CARDS, NOW).upcoming
    expect(later.pay).toEqual({ kind: 'pay', owed: { purpose: 'later', cents: 2000 } })
    // A deposit owed later is offered only while the business takes cards
    expect(accountSections([row('a', '2027-03-20T17:00:00.000Z', { payment: owed })], { hold: true, later: false }, NOW).upcoming[0].pay).toBeNull()
  })
})
