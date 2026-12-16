import { describe, expect, it } from 'vitest'
import { returnedKind } from './unapplied'

describe('returnedKind', () => {
  it('tells a deposit paid twice from a booking that could no longer take the money', () => {
    expect(returnedKind('already_paid')).toBe('paid_twice')
    expect(returnedKind('hold_lost')).toBe('not_held')
    expect(returnedKind('booking_canceled')).toBe('not_held')
    expect(returnedKind('booking_declined')).toBe('not_held')
    expect(returnedKind('amount_mismatch')).toBe('other')
    expect(returnedKind('estimate')).toBe('other')
  })
})
