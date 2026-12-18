import { describe, expect, it } from 'vitest'
import { emailDeposit } from './deposit-facts'
import { parseBookingSettings, type BookingSettings } from './settings'
import { ALL_CARDS, type OwedInput } from '@/lib/payments/owed'

const now = new Date('2026-12-14T12:00:00Z')
const payUrl = 'https://shop.example.com/booking/tok/pay'
const owed: OwedInput = {
  status: 'confirmed',
  payment: { method: null, depositCents: 2000, depositStatus: 'awaiting', paidCents: 0 },
  endsAt: '2026-12-20T12:00:00Z',
  isEstimate: false,
}
const noManual = parseBookingSettings({})
const withZelle: BookingSettings = {
  ...noManual,
  payments: { ...noManual.payments, zelle: { ...noManual.payments.zelle, enabled: true, handle: 'pay@shop.com', instructions: 'Add your code' } },
}
const deposit = (booking: Partial<OwedInput>, opts: { settings?: BookingSettings; cardAvailable?: boolean; payUrl?: string | null } = {}) =>
  emailDeposit({ booking: { ...owed, ...booking }, settings: opts.settings ?? noManual, cards: opts.cardAvailable ?? true ? ALL_CARDS : { hold: true, later: false }, payUrl: opts.payUrl === undefined ? payUrl : opts.payUrl, now })

describe('emailDeposit', () => {
  it('offers card alone when the business has no manual method', () => {
    expect(deposit({})).toEqual({ cents: 2000, collection: 'later', methods: [], payUrl })
  })

  it('offers card next to the manual methods', () => {
    expect(deposit({}, { settings: withZelle })).toEqual({ cents: 2000, collection: 'manual', methods: [{ method: 'zelle', handle: 'pay@shop.com', instructions: 'Add your code' }], payUrl })
  })

  it('offers no card when the business does not take cards, or without a pay link', () => {
    expect(deposit({}, { settings: withZelle, cardAvailable: false }).payUrl).toBeNull()
    expect(deposit({}, { payUrl: null })).toEqual({ cents: 2000, collection: 'later', methods: [], payUrl: null })
  })

  it('asks nothing of an estimate until its price is final', () => {
    expect(deposit({ isEstimate: true }, { settings: withZelle })).toEqual({ cents: 2000, collection: 'later', methods: [], payUrl: null })
    expect(deposit({ isEstimate: false, status: 'confirmed' }).payUrl).toBe(payUrl)
  })

  it('offers card on every status the pay page takes a later payment on', () => {
    expect(deposit({ status: 'pending' }).payUrl).toBe(payUrl)
    expect(deposit({ status: 'ready' }).payUrl).toBe(payUrl)
    // A held booking pays on its pay page; its placed emails wait for the payment
    expect(deposit({ status: 'awaiting_payment' }).payUrl).toBeNull()
    // Over, or ended
    expect(deposit({ status: 'canceled' }).payUrl).toBeNull()
    expect(deposit({ endsAt: '2026-12-01T12:00:00Z' }).payUrl).toBeNull()
  })

  it('says a card deposit was paid, and nothing about one paid by hand or not required', () => {
    expect(deposit({ payment: { method: 'card', depositCents: 2000, depositStatus: 'paid', paidCents: 2000 } })).toEqual({ cents: 2000, collection: 'card', methods: [], payUrl: null })
    expect(deposit({ payment: { method: 'zelle', depositCents: 2000, depositStatus: 'paid', paidCents: 2000 } }).collection).toBe('none')
    expect(deposit({ payment: { method: null, depositCents: 0, depositStatus: 'not_required', paidCents: 0 } }).collection).toBe('none')
    expect(deposit({ payment: null }).collection).toBe('none')
  })
})
