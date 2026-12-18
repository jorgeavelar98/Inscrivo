import { describe, expect, it } from 'vitest'
import { applicationFeeCents } from './fees'

describe('applicationFeeCents', () => {
  it('takes nothing without a rate', () => {
    expect(applicationFeeCents(5000, 0)).toBe(0)
  })

  it('takes the share of the charge, rounded to the cent', () => {
    expect(applicationFeeCents(5000, 200)).toBe(100)
    expect(applicationFeeCents(1999, 150)).toBe(30)
    expect(applicationFeeCents(1, 2500)).toBe(0)
  })

  it('never takes the whole charge or a negative amount', () => {
    expect(applicationFeeCents(2, 2500)).toBe(1)
    expect(applicationFeeCents(0, 200)).toBe(0)
    expect(applicationFeeCents(-5, 200)).toBe(0)
    expect(applicationFeeCents(5000, -100)).toBe(0)
  })
})
