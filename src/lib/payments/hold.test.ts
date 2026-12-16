import { describe, expect, it } from 'vitest'
import { cardHold, checkoutExpiresAt, holdSecondsLeft, payLaterExpiresAt, CHECKOUT_MIN_MINUTES, HOLD_GRACE_MINUTES, REQUEST_MAX_MINUTES } from './hold'

const now = new Date('2027-01-10T18:00:00Z')
const at = (min: number) => new Date(now.getTime() + min * 60_000)

describe('cardHold', () => {
  it('holds at least as long as Stripe keeps Checkout open, plus the grace', () => {
    const hold = cardHold(15, now)
    expect(hold.minutes).toBe(CHECKOUT_MIN_MINUTES)
    expect(hold.holdExpiresAt).toEqual(at(CHECKOUT_MIN_MINUTES + REQUEST_MAX_MINUTES + HOLD_GRACE_MINUTES))
  })

  it("uses the business's longer hold", () => {
    expect(cardHold(45, now)).toEqual({ minutes: 45, holdExpiresAt: at(53) })
  })
})

describe('checkoutExpiresAt', () => {
  it('closes the session the grace before the hold ends', () => {
    const { holdExpiresAt } = cardHold(15, now)
    // Created a few seconds after the hold was computed
    const created = new Date(now.getTime() + 5_000)
    expect(checkoutExpiresAt(holdExpiresAt, created)).toBe(Math.floor(at(35).getTime() / 1000))
  })

  it('always leaves Stripe its 30-minute minimum', () => {
    const { holdExpiresAt } = cardHold(15, now)
    const expires = checkoutExpiresAt(holdExpiresAt, now)!
    expect(expires * 1000 - now.getTime()).toBeGreaterThanOrEqual(CHECKOUT_MIN_MINUTES * 60_000)
  })

  it('refuses a new session when the hold has too little time left', () => {
    const { holdExpiresAt } = cardHold(15, now)
    // A session created at the end of the request that placed the hold always fits, however slow
    // the request: it can't run past the function limit (300 s on Vercel)
    expect(REQUEST_MAX_MINUTES * 60).toBeGreaterThanOrEqual(300)
    expect(checkoutExpiresAt(holdExpiresAt, at(4.75))).not.toBeNull()
    expect(checkoutExpiresAt(holdExpiresAt, at(REQUEST_MAX_MINUTES))).toBeNull()
    expect(checkoutExpiresAt(holdExpiresAt, at(20))).toBeNull()
  })

  it('always ends before the hold', () => {
    const { holdExpiresAt } = cardHold(60, now)
    expect(checkoutExpiresAt(holdExpiresAt, now)! * 1000).toBeLessThan(holdExpiresAt.getTime())
  })
})

describe('payLaterExpiresAt', () => {
  it('gives a pay-later session an hour', () => {
    expect(payLaterExpiresAt(now) * 1000 - now.getTime()).toBeGreaterThanOrEqual(60 * 60_000)
  })
})

describe('holdSecondsLeft', () => {
  it('counts down to the session close, not the hold end', () => {
    const { holdExpiresAt } = cardHold(15, now)
    expect(holdSecondsLeft(holdExpiresAt, now)).toBe(35 * 60)
    expect(holdSecondsLeft(holdExpiresAt, at(34.5))).toBe(30)
    expect(holdSecondsLeft(holdExpiresAt, at(36))).toBe(0)
    expect(holdSecondsLeft(null, now)).toBe(0)
  })
})
