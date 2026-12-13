import { describe, expect, it } from 'vitest'
import { centsToInput, parseMoneyInput } from './money'

describe('parseMoneyInput', () => {
  it('reads dot and comma decimals', () => {
    expect(parseMoneyInput('12')).toBe(1200)
    expect(parseMoneyInput('12.5')).toBe(1250)
    expect(parseMoneyInput('12,50')).toBe(1250)
    expect(parseMoneyInput('$ 0.99')).toBe(99)
  })

  it('reads a comma before three digits as a thousands separator', () => {
    expect(parseMoneyInput('1,500')).toBe(150000)
    expect(parseMoneyInput('1,500.25')).toBe(150025)
    expect(parseMoneyInput('12,345,678')).toBe(1234567800)
  })

  it('rejects text that is not a price', () => {
    expect(parseMoneyInput('')).toBeNull()
    expect(parseMoneyInput('abc')).toBeNull()
    expect(parseMoneyInput('1.234')).toBeNull()
    expect(parseMoneyInput('1,5000')).toBeNull()
    expect(parseMoneyInput('-5')).toBeNull()
  })
})

describe('centsToInput', () => {
  it('round-trips through parseMoneyInput', () => {
    for (const cents of [0, 99, 1250, 150000]) expect(parseMoneyInput(centsToInput(cents))).toBe(cents)
    expect(centsToInput(null)).toBe('')
  })
})
