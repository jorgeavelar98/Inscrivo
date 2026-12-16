import { describe, expect, it } from 'vitest'
import { bookingSettingsSchema } from './settings'
import { cartDeposit, cartSchema, commonWeekdays, isOrderable, lineProblems, planOrder, problemKey, snapQuantity, type CartLine, type OrderItem } from './order'

const BIZ = '11111111-1111-4111-8111-111111111111'
const CHEESECAKE = 'aaaaaaaa-0000-4000-8000-000000000001'
const CUPCAKES = 'aaaaaaaa-0000-4000-8000-000000000002'
const CUSTOM = 'aaaaaaaa-0000-4000-8000-000000000003'
const SERVICE = 'aaaaaaaa-0000-4000-8000-000000000004'

const base: Omit<OrderItem, 'id' | 'name'> = {
  bookingMode: 'preorder',
  isActive: true,
  archivedAt: null,
  priceCents: 3000,
  priceType: 'fixed',
  durationMin: null,
  optionGroups: [],
  customFields: [],
  quantityConstraints: { increment: 1, min: 1, max: null },
  availableWeekdays: null,
  leadTimeMin: null,
  approvalMode: null,
  deposit: null,
}

const items: OrderItem[] = [
  {
    ...base,
    id: CHEESECAKE,
    name: 'Cheesecake',
    priceType: 'starting_at',
    priceCents: 4000,
    optionGroups: [
      {
        id: 'size', name: 'Size', required: true, minSelect: 1, maxSelect: 1,
        options: [
          { id: '6in', label: '6 inch', priceDeltaCents: 0, durationDeltaMin: 0 },
          { id: '9in', label: '9 inch', priceDeltaCents: 2000, durationDeltaMin: 0 },
        ],
      },
    ],
    customFields: [{ id: 'msg', label: 'Message', type: 'text', required: true, placeholder: null, helpText: null, maxLength: 40, maxFiles: 1 }],
    availableWeekdays: [3, 4, 5, 6],
    leadTimeMin: 7 * 24 * 60,
  },
  { ...base, id: CUPCAKES, name: 'Cupcakes', priceCents: 350, quantityConstraints: { increment: 6, min: 6, max: 48 }, availableWeekdays: [5, 6] },
  { ...base, id: CUSTOM, name: 'Custom cake', priceType: 'quote', priceCents: null },
  { ...base, id: SERVICE, name: 'Tasting', bookingMode: 'appointment', durationMin: 30 },
]

const settings = bookingSettingsSchema.parse({ preorderLeadTimeMin: 2 * 24 * 60 })
const line = (overrides: Partial<CartLine>): CartLine => ({ itemId: CUPCAKES, quantity: 12, selections: {}, answers: [], notes: null, ...overrides })
const plan = (cart: CartLine[], s = settings) => planOrder({ businessId: BIZ, items, cart, settings: s, cardAvailable: false })

describe('cartSchema', () => {
  it('refuses empty carts, negative or fractional quantities and huge carts', () => {
    expect(cartSchema.safeParse([]).success).toBe(false)
    expect(cartSchema.safeParse([line({ quantity: -6 })]).success).toBe(false)
    expect(cartSchema.safeParse([line({ quantity: 1.5 })]).success).toBe(false)
    expect(cartSchema.safeParse(Array.from({ length: 21 }, () => line({})))).toMatchObject({ success: false })
    expect(cartSchema.safeParse([line({})]).success).toBe(true)
  })

  it('drops any price the client sends', () => {
    const parsed = cartSchema.parse([{ ...line({}), unitTotalCents: 1, totalCents: 1 }])
    expect(parsed[0]).not.toHaveProperty('unitTotalCents')
  })
})

describe('planOrder', () => {
  it('prices the cart from the catalog', () => {
    const r = plan([line({ quantity: 12 })])
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.plan.pricing).toMatchObject({ subtotalCents: 4200, totalCents: 4200, isEstimate: false, depositCents: 0 })
    expect(r.plan.lines[0]).toMatchObject({ itemId: CUPCAKES, quantity: 12, unitTotalCents: 350, lineTotalCents: 4200, notes: null })
    expect(r.plan.units).toBe(12)
    expect(r.plan.status).toBe('confirmed')
  })

  it('enforces quantity constraints (min, max, step)', () => {
    const problems = (quantity: number) => {
      const r = plan([line({ quantity })])
      return r.ok ? [] : r.problems.map((p) => p.code)
    }
    expect(problems(3)).toEqual(['too_few'])
    expect(problems(54)).toEqual(['too_many'])
    expect(problems(10)).toEqual(['step'])
    expect(problems(18)).toEqual([])
  })

  it('refuses items that are not orderable or not in this business', () => {
    const r = plan([line({ itemId: SERVICE, quantity: 1 }), line({ itemId: 'bbbbbbbb-0000-4000-8000-000000000009', quantity: 1 })])
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.problems).toEqual([
      { line: 0, field: 'item', code: 'unavailable' },
      { line: 1, field: 'item', code: 'unavailable' },
    ])
    expect(r.problems.map(problemKey)).toEqual(['lines.0.item', 'lines.1.item'])
  })

  it('checks options and answers per line', () => {
    const r = plan([line({ itemId: CHEESECAKE, quantity: 1, selections: { size: ['12in'] } })])
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.problems.map(problemKey).sort()).toEqual(['lines.0.answers.msg', 'lines.0.selections.size'])
  })

  it('an estimate waits for the business, deposit on the floor price', () => {
    const s = bookingSettingsSchema.parse({ deposit: { type: 'percent', value: 50 }, payments: { zelle: { enabled: true, handle: 'x' } } })
    const r = plan([line({ itemId: CHEESECAKE, quantity: 1, selections: { size: ['9in'] }, answers: [{ fieldId: 'msg', value: 'Happy birthday' }] })], s)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.plan.isEstimate).toBe(true)
    expect(r.plan.pricing).toMatchObject({ totalCents: 6000, depositCents: 3000, isEstimate: true, depositRule: { type: 'percent', value: 50 } })
    // Instructions come with the final price, not now
    expect(r.plan.status).toBe('pending')
    expect(r.plan.deposit).toEqual({ cents: 3000, collection: 'later', methods: [], options: [] })
    expect(r.plan.answers).toEqual([{ fieldId: 'msg', label: 'Message', type: 'text', value: 'Happy birthday', line: 0, itemId: CHEESECAKE }])
  })

  it('a price-on-request item makes the order a request with no deposit yet', () => {
    const s = bookingSettingsSchema.parse({ deposit: { type: 'percent', value: 50 } })
    const r = plan([line({ itemId: CUSTOM, quantity: 1 }), line({ quantity: 6 })], s)
    if (!r.ok) throw new Error('expected ok')
    expect(r.plan.pricing).toMatchObject({ subtotalCents: 2100, isEstimate: true, depositCents: 0 })
    expect(r.plan.status).toBe('pending')
    expect(r.plan.deposit.collection).toBe('none')
  })

  it('a fixed-price order with manual methods waits for the deposit', () => {
    const s = bookingSettingsSchema.parse({ deposit: { type: 'percent', value: 50 }, payments: { zelle: { enabled: true, handle: 'pay@x' } } })
    const r = plan([line({ quantity: 12 })], s)
    if (!r.ok) throw new Error('expected ok')
    expect(r.plan.status).toBe('pending')
    expect(r.plan.deposit).toEqual({ cents: 2100, collection: 'manual', methods: ['zelle'], options: ['manual'] })
    expect(r.plan.payment).toEqual({ method: null, depositCents: 2100, depositStatus: 'awaiting', paidCents: 0, statusAfterPayment: 'confirmed' })
  })

  it('manual approval on any item makes the order pending', () => {
    const custom = items.map((i) => (i.id === CUPCAKES ? { ...i, approvalMode: 'manual' as const } : i))
    const r = planOrder({ businessId: BIZ, items: custom, cart: [line({})], settings, cardAvailable: false })
    if (!r.ok) throw new Error('expected ok')
    expect(r.plan.status).toBe('pending')
  })

  it('uses the longest lead time and the common weekdays', () => {
    const r = plan([line({}), line({ itemId: CHEESECAKE, quantity: 1, selections: { size: ['6in'] }, answers: [{ fieldId: 'msg', value: 'Hi' }] })])
    if (!r.ok) throw new Error('expected ok')
    expect(r.plan.leadTimeMin).toBe(7 * 24 * 60)
    expect(r.plan.weekdays).toEqual([5, 6])
    const only = plan([line({ itemId: CUSTOM, quantity: 1 })])
    if (!only.ok) throw new Error('expected ok')
    expect(only.plan.leadTimeMin).toBe(2 * 24 * 60)
    expect(only.plan.weekdays).toBeNull()
  })
})

describe('cartDeposit', () => {
  const business = { type: 'fixed' as const, value: 1000 }
  it('uses the business rule unless every item has its own; the largest wins', () => {
    expect(cartDeposit([null], business, 5000, false)).toEqual({ cents: 1000, rule: business })
    expect(cartDeposit([null, { type: 'percent', value: 50 }], business, 5000, false)).toEqual({ cents: 2500, rule: { type: 'percent', value: 50 } })
    expect(cartDeposit([{ type: 'none', value: 0 }], business, 5000, false).cents).toBe(0)
  })
})

describe('helpers', () => {
  it('commonWeekdays intersects, null meaning any', () => {
    expect(commonWeekdays([null, null])).toBeNull()
    expect(commonWeekdays([[1, 2, 3], null, [2, 3, 4]])).toEqual([2, 3])
    expect(commonWeekdays([[1], [2]])).toEqual([])
  })

  it('snapQuantity moves to the next allowed amount', () => {
    const c = { increment: 6, min: 6, max: 48 }
    expect(snapQuantity(1, c)).toBe(6)
    expect(snapQuantity(7, c)).toBe(12)
    expect(snapQuantity(100, c)).toBe(48)
    expect(snapQuantity(50, { increment: 4, min: 6, max: 20 })).toBe(18)
  })

  it('isOrderable needs an active, unarchived preorder item', () => {
    expect(isOrderable(items[0])).toBe(true)
    expect(isOrderable({ ...items[0], isActive: false })).toBe(false)
    expect(isOrderable({ ...items[0], archivedAt: '2027-01-01' })).toBe(false)
    expect(isOrderable(items[3])).toBe(false)
  })

  it('planOrder accepts picked files in the browser and snapshots uploaded ones on the server', () => {
    const withFiles: OrderItem = { ...items[2], customFields: [{ id: 'pic', label: 'Photos', type: 'file_upload', required: true, placeholder: null, helpText: null, maxLength: null, maxFiles: 3 }] }
    const base = { businessId: BIZ, items: [withFiles], settings, cardAvailable: false }
    const picked = line({ itemId: CUSTOM, quantity: 1, answers: [{ fieldId: 'pic', files: ['local-1', 'local-2'] }] })
    expect(planOrder({ ...base, cart: [picked] }).ok).toBe(false)
    expect(planOrder({ ...base, cart: [picked], fileOk: () => true }).ok).toBe(true)
    const uploaded = line({ itemId: CUSTOM, quantity: 1, answers: [{ fieldId: 'pic', files: [`${BIZ}/intake/a.jpg`, `${BIZ}/intake/b.jpg`] }] })
    const res = planOrder({ ...base, cart: [uploaded] })
    expect(res.ok && res.plan.answers).toEqual([{ fieldId: 'pic', label: 'Photos', type: 'file_upload', value: '', files: [`${BIZ}/intake/a.jpg`, `${BIZ}/intake/b.jpg`], line: 0, itemId: CUSTOM }])
  })

  it('lineProblems reports file answers outside the business folder', () => {
    const withFile: OrderItem = { ...items[2], customFields: [{ id: 'pic', label: 'Photo', type: 'file_upload', required: false, placeholder: null, helpText: null, maxLength: null, maxFiles: 1 }] }
    expect(lineProblems(withFile, line({ itemId: CUSTOM, quantity: 1, answers: [{ fieldId: 'pic', value: 'other/intake/x.png' }] }), 0, BIZ)).toEqual([
      { line: 0, field: 'answers', fieldId: 'pic', code: 'file' },
    ])
  })
})
