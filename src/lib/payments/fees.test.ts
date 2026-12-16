import { describe, expect, it } from 'vitest'
import { applicationFeeCents } from './fees'

describe('applicationFeeCents', () => {
  it('takes nothing by default', () => {
    expect(applicationFeeCents(5000)).toBe(0)
  })

  it('computes a percentage plus a fixed part, rounded to the cent', () => {
    expect(applicationFeeCents(5000, { basisPoints: 200, fixedCents: 0 })).toBe(100)
    expect(applicationFeeCents(1999, { basisPoints: 150, fixedCents: 30 })).toBe(60)
  })

  it('never exceeds the charge or goes negative', () => {
    expect(applicationFeeCents(20, { basisPoints: 0, fixedCents: 50 })).toBe(20)
    expect(applicationFeeCents(0, { basisPoints: 200, fixedCents: 0 })).toBe(0)
    expect(applicationFeeCents(-5)).toBe(0)
  })
})
