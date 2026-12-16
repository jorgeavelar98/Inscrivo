import { describe, expect, it } from 'vitest'
import { buildIcs } from '@/lib/ics'
import { feedEvents, type FeedOptions, type FeedRow } from './feed'

const row = (over: Partial<FeedRow> = {}): FeedRow => ({
  id: 'b1',
  type: 'appointment',
  status: 'confirmed',
  reference: 'ABC123',
  startsAt: '2027-03-09T17:00:00.000Z',
  endsAt: '2027-03-09T18:00:00.000Z',
  version: 4,
  updatedAt: '2027-03-01T00:00:00.000Z',
  customerName: 'Ana Ruiz',
  staffName: 'Tina',
  lines: [{ name: 'Gel manicure', quantity: 1, options: ['Long', 'Art'] }],
  ...over,
})
const opts = (over: Partial<FeedOptions> = {}): FeedOptions => ({
  scope: 'business',
  staffCount: 2,
  labels: { pickup: 'Pickup · {name}', requested: 'Requested', with: 'With {name}' },
  uidDomain: 'inscrivo.com',
  dashboardUrl: (r) => `https://app.inscrivo.com/test-nails/bookings?booking=${r.id}`,
  ...over,
})

describe('feedEvents', () => {
  it('shows the service and the customer\'s name, with a stable uid and the version as sequence', () => {
    const [e] = feedEvents([row()], opts())
    expect(e).toMatchObject({ uid: 'b1@inscrivo.com', summary: 'Gel manicure · Ana Ruiz', status: 'CONFIRMED', sequence: 4 })
    expect(e.description).toBe('Gel manicure (Long, Art)\nWith Tina\nABC123')
    expect(e.url).toContain('booking=b1')
  })

  it('never carries contact details, notes or answers', () => {
    // FeedRow has no field for them; the built calendar has nothing but the name
    const ics = buildIcs(feedEvents([row()], opts()))
    expect(ics).not.toMatch(/@example|\+1|MAILTO|ATTENDEE|ORGANIZER/i)
  })

  it('marks requests tentative and leaves closed and held bookings out', () => {
    const events = feedEvents(
      [row({ id: 'p', status: 'pending' }), ...(['canceled', 'declined', 'expired', 'awaiting_payment'] as const).map((status) => row({ id: status, status })), row({ id: 'done', status: 'completed' })],
      opts(),
    )
    expect(events.map((e) => [e.uid, e.status, e.summary])).toEqual([
      ['p@inscrivo.com', 'TENTATIVE', 'Requested: Gel manicure · Ana Ruiz'],
      ['done@inscrivo.com', 'CONFIRMED', 'Gel manicure · Ana Ruiz'],
    ])
  })

  it('shows orders as pickups with their lines', () => {
    const [e] = feedEvents([row({ type: 'preorder', lines: [{ name: 'Cupcakes', quantity: 2, options: ['Vanilla'] }, { name: 'Cheesecake', quantity: 1, options: [] }] })], opts())
    expect(e.summary).toBe('Pickup · Ana Ruiz')
    expect(e.description).toBe('2 × Cupcakes (Vanilla)\nCheesecake\nABC123')
  })

  it('names the staff member only in the business feed of a business with several', () => {
    expect(feedEvents([row()], opts({ scope: 'staff' }))[0].description).not.toContain('Tina')
    expect(feedEvents([row()], opts({ staffCount: 1 }))[0].description).not.toContain('Tina')
  })

  it('falls back to the reference without a name', () => {
    expect(feedEvents([row({ customerName: ' ' })], opts())[0].summary).toBe('Gel manicure · ABC123')
  })
})
