import { describe, expect, it } from 'vitest'
import { backoffAt } from './retry'

const now = new Date('2032-01-01T12:00:00Z')
const plus = (min: number) => new Date(now.getTime() + min * 60_000)

describe('backoffAt', () => {
  it('doubles from the base wait per attempt, up to the maximum', () => {
    expect(backoffAt({ attempts: 1, now, baseMin: 5, maxMin: 360 })).toEqual(plus(5))
    expect(backoffAt({ attempts: 2, now, baseMin: 5, maxMin: 360 })).toEqual(plus(10))
    expect(backoffAt({ attempts: 4, now, baseMin: 5, maxMin: 360 })).toEqual(plus(40))
    expect(backoffAt({ attempts: 500, now, baseMin: 5, maxMin: 360 })).toEqual(plus(360))
    expect(backoffAt({ attempts: 0, now, baseMin: 5, maxMin: 360 })).toEqual(plus(5))
  })

  it('never waits past a deadline still ahead, and ignores one already gone', () => {
    expect(backoffAt({ attempts: 3, now, baseMin: 5, maxMin: 360, notAfter: plus(7) })).toEqual(plus(7))
    expect(backoffAt({ attempts: 3, now, baseMin: 5, maxMin: 360, notAfter: plus(-7) })).toEqual(plus(20))
    expect(backoffAt({ attempts: 3, now, baseMin: 5, maxMin: 360, notAfter: null })).toEqual(plus(20))
  })
})
