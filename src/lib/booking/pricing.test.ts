import { describe, expect, it } from 'vitest'
import { priceBooking, quantityProblem, validateSelections, type LineInput } from './pricing'
import type { OptionGroup } from '@/lib/catalog/schema'

const addOns: OptionGroup = {
  id: 'addons',
  name: 'Add-ons',
  required: false,
  minSelect: 0,
  maxSelect: null,
  options: [
    { id: 'art', label: 'Nail art', priceDeltaCents: 1500, durationDeltaMin: 20 },
    { id: 'gel', label: 'Gel removal', priceDeltaCents: 1000, durationDeltaMin: 15 },
  ],
}
const shape: OptionGroup = {
  id: 'shape',
  name: 'Shape',
  required: true,
  minSelect: 1,
  maxSelect: 1,
  options: [
    { id: 'almond', label: 'Almond', priceDeltaCents: 0, durationDeltaMin: 0 },
    { id: 'coffin', label: 'Coffin', priceDeltaCents: 500, durationDeltaMin: 0 },
  ],
}

const manicure: LineInput['item'] = {
  id: 'mani',
  name: 'Gel manicure',
  priceCents: 4500,
  priceType: 'fixed',
  durationMin: 60,
  optionGroups: [shape, addOns],
  quantityConstraints: { increment: 1, min: 1, max: null },
}

describe('priceBooking', () => {
  it('adds option prices and durations', () => {
    const p = priceBooking([{ item: manicure, selections: { shape: ['coffin'], addons: ['art', 'gel'] }, quantity: 1 }], { type: 'none', value: 0 })
    expect(p.totalCents).toBe(4500 + 500 + 1500 + 1000)
    expect(p.durationMin).toBe(60 + 20 + 15)
    expect(p.lines[0].options.map((o) => o.label)).toEqual(['Coffin', 'Nail art', 'Gel removal'])
    expect(p.isEstimate).toBe(false)
  })

  it('applies staff price and duration overrides', () => {
    const p = priceBooking([{ item: manicure, selections: { shape: ['almond'] }, quantity: 1, staffOverride: { priceCents: 6000, durationMin: 45 } }], { type: 'none', value: 0 })
    expect(p.totalCents).toBe(6000)
    expect(p.durationMin).toBe(45)
  })

  it('computes deposits', () => {
    const line = { item: manicure, selections: { shape: ['almond'] }, quantity: 1 }
    expect(priceBooking([line], { type: 'fixed', value: 2000 }).depositCents).toBe(2000)
    expect(priceBooking([line], { type: 'fixed', value: 9000 }).depositCents).toBe(4500)
    expect(priceBooking([line], { type: 'percent', value: 50 }).depositCents).toBe(2250)
    const full = priceBooking([line], { type: 'full', value: 0 })
    expect(full.depositCents).toBe(4500)
    expect(full.balanceCents).toBe(0)
  })

  it('multiplies lines by quantity for preorders', () => {
    const cupcake = { ...manicure, id: 'cup', name: 'Cupcake', priceCents: 350, optionGroups: [], durationMin: null }
    const p = priceBooking([{ item: cupcake, selections: {}, quantity: 12 }], { type: 'percent', value: 50 })
    expect(p.totalCents).toBe(4200)
    expect(p.depositCents).toBe(2100)
  })

  it('treats quote and starting-at prices as estimates', () => {
    const quote = { ...manicure, priceType: 'quote' as const, priceCents: null }
    const q = priceBooking([{ item: quote, selections: { shape: ['almond'] }, quantity: 1 }], { type: 'percent', value: 50 })
    expect(q).toMatchObject({ totalCents: 0, isEstimate: true, depositCents: 0 })
    expect(priceBooking([{ item: quote, selections: {}, quantity: 1 }], { type: 'fixed', value: 2500 }).depositCents).toBe(2500)
    const from = { ...manicure, priceType: 'starting_at' as const }
    expect(priceBooking([{ item: from, selections: {}, quantity: 1 }], { type: 'none', value: 0 }).isEstimate).toBe(true)
  })
})

describe('validateSelections', () => {
  it('enforces required, min and max', () => {
    expect(validateSelections([shape], {})).toEqual([{ groupId: 'shape', code: 'required' }])
    expect(validateSelections([shape], { shape: ['almond', 'coffin'] })).toEqual([{ groupId: 'shape', code: 'too_many' }])
    expect(validateSelections([shape], { shape: ['nope'] })).toContainEqual({ groupId: 'shape', code: 'unknown_option' })
    expect(validateSelections([shape, addOns], { shape: ['almond'] })).toEqual([])
  })
})

describe('quantityProblem', () => {
  it('checks min, max and increments', () => {
    const c = { increment: 6, min: 6, max: 48 }
    expect(quantityProblem(6, c)).toBeNull()
    expect(quantityProblem(12, c)).toBeNull()
    expect(quantityProblem(8, c)).toBe('step')
    expect(quantityProblem(0, c)).toBe('too_few')
    expect(quantityProblem(54, c)).toBe('too_many')
  })
})
