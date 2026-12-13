import { describe, expect, it } from 'vitest'
import { itemInputSchema } from './schema'
import { itemInputToRow, itemToInput, kindForMode, toCatalogItem, toTemplate, type ItemRow } from './model'

const row: ItemRow = {
  id: 'i1',
  business_id: 'b1',
  category_id: '5b0e7a43-2d1c-4f6e-9a7b-3c2d1e0f9a8b',
  slug: 'gel',
  kind: 'service',
  booking_mode: 'appointment',
  name: 'Gel',
  description: null,
  photos: [{ path: 'b1/catalog/x.jpg', alt: null }, { nope: true }],
  price_cents: 4500,
  price_type: 'fixed',
  duration_min: 60,
  buffer_after_min: 10,
  available_weekdays: null,
  lead_time_min: null,
  approval_mode: null,
  deposit: null,
  option_groups: [
    { id: 'g', name: 'Length', required: true, minSelect: 1, maxSelect: 1, options: [{ id: 'l', label: 'Long', priceDeltaCents: 1000, durationDeltaMin: 15 }] },
    { id: 'broken' },
  ],
  custom_fields: [],
  quantity_constraints: {},
  tags: [],
  details: null,
  featured: true,
  sort: 3,
  is_active: true,
  is_visible: false,
  archived_at: null,
}

describe('toCatalogItem', () => {
  it('parses JSON columns and drops invalid entries instead of failing', () => {
    const item = toCatalogItem(row)
    expect(item.photos).toEqual([{ path: 'b1/catalog/x.jpg', alt: null }])
    expect(item.optionGroups.map((g) => g.id)).toEqual(['g'])
    expect(item.quantityConstraints).toEqual({ increment: 1, min: 1, max: null })
    expect(item.isVisible).toBe(false)
  })

  it('falls back on unknown enum values', () => {
    const item = toCatalogItem({ ...row, booking_mode: 'teleport', price_type: 'barter', kind: 'thing', approval_mode: 'maybe' })
    expect(item.bookingMode).toBe('display_only')
    expect(item.priceType).toBe('quote')
    expect(item.kind).toBe('service')
    expect(item.approvalMode).toBeNull()
  })
})

describe('itemInputToRow', () => {
  const base = itemToInput(toCatalogItem(row))

  it('round-trips an item through the editor input', () => {
    const parsed = itemInputSchema.parse(base)
    const out = itemInputToRow(parsed, 'beauty')
    expect(out).toMatchObject({ name: 'Gel', price_cents: 4500, duration_min: 60, buffer_after_min: 10, is_visible: false, kind: 'service' })
  })

  it('clears rules that do not apply to the booking mode', () => {
    const preorder = itemInputToRow(
      itemInputSchema.parse({ ...base, bookingMode: 'preorder', quantityConstraints: { increment: 12, min: 12, max: 48 } }),
      'food',
    )
    expect(preorder).toMatchObject({ kind: 'product', duration_min: null, buffer_after_min: 0, quantity_constraints: { increment: 12, min: 12, max: 48 } })
    expect((preorder.option_groups as { options: { durationDeltaMin: number }[] }[])[0].options[0].durationDeltaMin).toBe(0)

    const shown = itemInputToRow(itemInputSchema.parse({ ...base, bookingMode: 'display_only' }), 'beauty')
    expect(shown.option_groups).toEqual([])
    expect(shown.custom_fields).toEqual([])
    expect(shown.quantity_constraints).toEqual({ increment: 1, min: 1, max: null })
  })

  it('stores trimmed details, and none when everything is blank', () => {
    const blank = { overview: '  ', options: ['', ' '], included: [], notIncluded: [''], audience: null, timeframe: '', process: [] }
    expect(itemInputToRow(itemInputSchema.parse({ ...base, details: blank }), 'services').details).toBeNull()
    const filled = itemInputToRow(
      itemInputSchema.parse({ ...base, details: { ...blank, overview: ' Full tear-off. ', included: ['Permit', '', '  Cleanup '], timeframe: '2 days' } }),
      'services',
    )
    expect(filled.details).toEqual({ overview: 'Full tear-off.', options: [], included: ['Permit', 'Cleanup'], notIncluded: [], audience: null, timeframe: '2 days', process: [] })
  })

  it('stores the price only for priced types', () => {
    expect(itemInputToRow(itemInputSchema.parse({ ...base, priceType: 'quote' }), 'beauty').price_cents).toBeNull()
    expect(itemInputToRow(itemInputSchema.parse({ ...base, priceType: 'free', priceCents: 900 }), 'beauty').price_cents).toBe(0)
  })
})

describe('itemInputSchema', () => {
  const base = itemToInput(toCatalogItem(row))
  it('requires a duration for appointments and a price for priced types', () => {
    expect(itemInputSchema.safeParse({ ...base, durationMin: null }).success).toBe(false)
    expect(itemInputSchema.safeParse({ ...base, bookingMode: 'quote_request', durationMin: null }).success).toBe(true)
    expect(itemInputSchema.safeParse({ ...base, priceCents: null }).success).toBe(false)
    expect(itemInputSchema.safeParse({ ...base, priceType: 'quote', priceCents: null }).success).toBe(true)
  })
  it('rejects duplicate ids, which would make selections ambiguous', () => {
    const g = base.optionGroups[0]
    expect(itemInputSchema.safeParse({ ...base, optionGroups: [g, g] }).success).toBe(false)
    expect(itemInputSchema.safeParse({ ...base, optionGroups: [{ ...g, options: [g.options[0], g.options[0]] }] }).success).toBe(false)
  })
})

describe('kindForMode', () => {
  it('derives service or product', () => {
    expect(kindForMode('appointment', 'food')).toBe('service')
    expect(kindForMode('preorder', 'beauty')).toBe('product')
    expect(kindForMode('display_only', 'food')).toBe('product')
    expect(kindForMode('display_only', 'services')).toBe('service')
    expect(kindForMode('quote_request', 'food')).toBe('service')
  })
})

describe('toTemplate', () => {
  it('returns null for an invalid definition', () => {
    expect(toTemplate({ id: 't', category_id: null, definition: { name: 'x' }, sort: 0 })).toBeNull()
    expect(toTemplate({ id: 't', category_id: null, definition: row.option_groups && (row.option_groups as unknown[])[0] as never, sort: 0 })?.definition.name).toBe('Length')
  })
})
