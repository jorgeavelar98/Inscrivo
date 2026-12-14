import { describe, expect, it } from 'vitest'
import { messages } from '@/lib/i18n/messages'
import { totalLabel } from './present'

describe('totalLabel', () => {
  const m = messages.en
  it('shows the amount, or "from" for an estimate when asked', () => {
    expect(totalLabel({ totalCents: 8600, isEstimate: false }, m, 'en')).toBe('$86')
    expect(totalLabel({ totalCents: 6000, isEstimate: true }, m, 'en')).toBe('$60')
    expect(totalLabel({ totalCents: 6000, isEstimate: true }, m, 'en', { from: true })).toBe('from $60')
  })
  it('never says $0 for an order that has no price yet', () => {
    expect(totalLabel({ totalCents: 0, isEstimate: true }, m, 'en', { from: true })).toBe('Price on request')
    expect(totalLabel({ totalCents: 0, isEstimate: true }, messages.es, 'es')).toBe(messages.es.common.priceOnRequest)
    expect(totalLabel({ totalCents: 0, isEstimate: false }, m, 'en')).toBe('$0')
  })
})
