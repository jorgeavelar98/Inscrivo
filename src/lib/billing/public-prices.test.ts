import { describe, expect, it } from 'vitest'
import { answerWithPrices, planPriceText, type PublicPrices } from './public-prices'

const prices: PublicPrices = {
  basic: { monthlyCents: 6900, setupCents: 39900 },
  standard: { monthlyCents: 9900, setupCents: 69900 },
  pro: { monthlyCents: 19900, setupCents: 119900 },
}
const item = { answer: 'Basic {basicSetup} + {basicMonthly}; Standard {standardSetup} + {standardMonthly}; Pro {proSetup} + {proMonthly}.', answerWithoutPrices: 'Ask us.' }

describe('prices on the marketing site', () => {
  it('formats what Stripe has', () => {
    expect(planPriceText(prices, 'pro', 'en')).toEqual({ monthly: '$199', setup: '$1,199' })
    expect(planPriceText({ ...prices, basic: { monthlyCents: 6950, setupCents: null } }, 'basic', 'en')).toEqual({ monthly: '$69.50', setup: null })
  })
  it('shows "ask us" when they could not be read', () => {
    expect(planPriceText(null, 'basic', 'en')).toBeNull()
    expect(answerWithPrices(item, null, 'en')).toBe('Ask us.')
  })
  it('fills the FAQ from the same prices, and never shows a placeholder', () => {
    expect(answerWithPrices(item, prices, 'en')).toBe('Basic $399 + $69; Standard $699 + $99; Pro $1,199 + $199.')
    expect(answerWithPrices(item, { ...prices, pro: { monthlyCents: 19900, setupCents: null } }, 'en')).toBe('Ask us.')
    expect(answerWithPrices({ answer: 'No prices here.' }, null, 'en')).toBe('No prices here.')
  })
})
