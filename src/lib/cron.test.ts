import { describe, expect, it } from 'vitest'
import { cronAuthorized, drainClaimed } from './cron'

describe('cronAuthorized', () => {
  const secret = 'a-long-enough-test-secret'
  it('accepts only the exact bearer secret', () => {
    expect(cronAuthorized(`Bearer ${secret}`, secret)).toBe(true)
    expect(cronAuthorized(`Bearer ${secret}x`, secret)).toBe(false)
    expect(cronAuthorized(secret, secret)).toBe(false)
    expect(cronAuthorized(null, secret)).toBe(false)
  })
  it('refuses everything without a strong secret', () => {
    expect(cronAuthorized('Bearer ', '')).toBe(false)
    expect(cronAuthorized('Bearer short', 'short')).toBe(false)
    expect(cronAuthorized('Bearer x', null)).toBe(false)
  })
})

describe('drainClaimed', () => {
  /** A queue of due rows, a clock that work moves forward, and a record of what was claimed and worked */
  function setup(due: number, msPerPage = 0) {
    let t = 0
    let left = due
    const worked: number[][] = []
    let next = 0
    return {
      worked,
      now: () => t,
      claim: async (limit: number) => {
        const n = Math.min(limit, left)
        left -= n
        return Array.from({ length: n }, () => next++)
      },
      work: async (rows: readonly number[]) => {
        worked.push([...rows])
        t += msPerPage
      },
      left: () => left,
    }
  }

  it('works on every row it claims, page by page, until none is due', async () => {
    const q = setup(25)
    expect(await drainClaimed({ deadline: new Date(1000), page: 10, claim: q.claim, work: q.work, now: q.now })).toBe(25)
    expect(q.worked.map((p) => p.length)).toEqual([10, 10, 5])
    expect(q.left()).toBe(0)
  })

  it('claims nothing more once the deadline passes, so no row is claimed and skipped', async () => {
    const q = setup(100, 400)
    const claimed = await drainClaimed({ deadline: new Date(1000), page: 10, claim: q.claim, work: q.work, now: q.now })
    // Three pages start before the deadline; every row claimed was worked on, the rest stay due
    expect(claimed).toBe(30)
    expect(q.worked.flat()).toHaveLength(claimed)
    expect(q.left()).toBe(70)
  })

  it('starts nothing when the run is already out of time, and stops at an empty claim', async () => {
    const late = setup(5)
    expect(await drainClaimed({ deadline: new Date(0), page: 10, claim: late.claim, work: late.work, now: () => 1 })).toBe(0)
    expect(late.left()).toBe(5)
    const empty = setup(0)
    expect(await drainClaimed({ deadline: new Date(1000), page: 10, claim: empty.claim, work: empty.work, now: empty.now })).toBe(0)
    expect(empty.worked).toEqual([])
  })

  it('stops when writing back fails, leaving the page leased for a later run', async () => {
    const q = setup(30)
    await expect(drainClaimed({ deadline: new Date(1000), page: 10, claim: q.claim, work: async () => { throw new Error('schedule failed') }, now: q.now })).rejects.toThrow('schedule failed')
    expect(q.left()).toBe(20)
  })
})
