import { describe, expect, it } from 'vitest'
import { adjustPricing, buildPrepSheet, readSnapshotLines, type PrepOrder } from './prep'
import type { PricingSnapshot } from './pricing'
import type { PaymentSnapshot } from './status'

const AM = { startsAt: '2027-03-13T18:00:00.000Z', endsAt: '2027-03-13T20:00:00.000Z' }
const PM = { startsAt: '2027-03-13T22:00:00.000Z', endsAt: '2027-03-14T00:00:00.000Z' }

function order(o: Partial<PrepOrder> & Pick<PrepOrder, 'reference' | 'lines'>): PrepOrder {
  return { id: o.reference, status: 'confirmed', customerName: 'Ana', windowId: 'w', ...AM, ...o }
}
const line = (name: string, quantity: number, options: string[] = [], notes: string | null = null) => ({ itemId: name, name, quantity, options, notes, lineTotalCents: null })

describe('buildPrepSheet', () => {
  it('totals the same item and options per window, in time order', () => {
    const sheet = buildPrepSheet([
      order({ reference: 'B', ...PM, lines: [line('Cupcakes', 12, ['Vanilla'])] }),
      order({ reference: 'A', lines: [line('Cupcakes', 6, ['Vanilla']), line('Cheesecake', 1, ['9 inch', 'Berries'], 'No nuts')] }),
      order({ reference: 'C', lines: [line('Cupcakes', 12, ['Vanilla']), line('Cheesecake', 1, ['Berries', '9 inch'])] }),
      order({ reference: 'D', status: 'canceled', lines: [line('Cupcakes', 48, ['Vanilla'])] }),
      order({ reference: 'E', status: 'awaiting_payment', lines: [line('Cupcakes', 48, ['Vanilla'])] }),
    ])
    expect(sheet.map((w) => [w.startsAt, w.orders])).toEqual([[AM.startsAt, 2], [PM.startsAt, 1]])
    expect(sheet[0].rows).toEqual([
      { itemId: 'Cheesecake', name: 'Cheesecake', options: ['9 inch', 'Berries'], quantity: 2, references: ['A', 'C'], notes: [{ reference: 'A', text: 'No nuts' }] },
      { itemId: 'Cupcakes', name: 'Cupcakes', options: ['Vanilla'], quantity: 18, references: ['A', 'C'], notes: [] },
    ])
    expect(sheet[1].rows[0].quantity).toBe(12)
  })

  it('keeps different options apart and old orders without a time last', () => {
    const sheet = buildPrepSheet([
      order({ reference: 'A', startsAt: null, endsAt: null, lines: [line('Cupcakes', 6, ['Vanilla'])] }),
      order({ reference: 'B', lines: [line('Cupcakes', 6, ['Vanilla']), line('Cupcakes', 6, ['Chocolate'])] }),
    ])
    expect(sheet.map((w) => w.startsAt)).toEqual([AM.startsAt, null])
    expect(sheet[0].rows.map((r) => r.options[0])).toEqual(['Chocolate', 'Vanilla'])
  })
})

describe('readSnapshotLines', () => {
  it('reads new orders, appointments and Preordy imports', () => {
    expect(readSnapshotLines([{ itemId: 'x', name: 'Cake', quantity: 2, options: ['Big'], notes: 'hi', lineTotalCents: 100 }])).toEqual([
      { itemId: 'x', name: 'Cake', quantity: 2, options: ['Big'], notes: 'hi', lineTotalCents: 100 },
    ])
    expect(readSnapshotLines([{ itemId: 'g', name: 'Gel', durationMin: 60, options: ['Long'] }])[0]).toMatchObject({ quantity: 1, options: ['Long'] })
    expect(readSnapshotLines([{ itemId: null, name: 'Tres leches', quantity: 1, options: [{ groupName: 'Size', label: '8"' }] }])[0].options).toEqual(['8"'])
    expect(readSnapshotLines(null)).toEqual([])
    expect(readSnapshotLines([null, 3])).toEqual([])
  })
})

describe('adjustPricing', () => {
  const pricing: PricingSnapshot = {
    currency: 'usd', lines: [], subtotalCents: 4000, totalCents: 4000, isEstimate: true,
    depositCents: 2000, balanceCents: 2000, durationMin: 0, depositRule: { type: 'percent', value: 50 },
  }
  const owed: PaymentSnapshot = { method: null, depositCents: 2000, depositStatus: 'awaiting', paidCents: 0 }
  const now = new Date('2027-03-10T12:00:00Z')

  it('sets the final total and recomputes an owed deposit', () => {
    const r = adjustPricing(pricing, owed, 7000, 'Three tiers', { type: 'none', value: 0 }, now)
    expect(r.pricing).toMatchObject({ totalCents: 7000, isEstimate: false, depositCents: 3500, balanceCents: 3500, subtotalCents: 4000 })
    expect(r.pricing.adjustment).toEqual({ fromCents: 4000, toCents: 7000, note: 'Three tiers', at: now.toISOString() })
    expect(r.payment).toEqual({ ...owed, depositCents: 3500 })
  })

  it('a quote with no deposit starts owing one once priced', () => {
    const quote = { ...pricing, subtotalCents: 0, totalCents: 0, depositCents: 0, balanceCents: 0 }
    const r = adjustPricing(quote, { ...owed, depositCents: 0, depositStatus: 'not_required' }, 10000, null, { type: 'none', value: 0 }, now)
    expect(r.payment).toMatchObject({ depositCents: 5000, depositStatus: 'awaiting' })
  })

  it('keeps a paid deposit and keeps the original estimate across changes', () => {
    const paid: PaymentSnapshot = { method: 'zelle', depositCents: 2000, depositStatus: 'paid', paidCents: 2000 }
    const first = adjustPricing(pricing, paid, 5000, null, { type: 'none', value: 0 }, now)
    expect(first.payment).toBe(paid)
    expect(first.pricing).toMatchObject({ depositCents: 2000, balanceCents: 3000 })
    const second = adjustPricing(first.pricing, paid, 4500, null, { type: 'none', value: 0 }, now)
    expect(second.pricing.adjustment).toMatchObject({ fromCents: 4000, toCents: 4500 })
  })

  it('uses the fallback rule for snapshots without one (imports)', () => {
    const { depositRule: _r, ...old } = pricing
    void _r
    expect(adjustPricing(old, owed, 3000, null, { type: 'fixed', value: 1000 }, now).pricing.depositCents).toBe(1000)
  })
})
