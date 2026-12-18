import { describe, expect, it, vi } from 'vitest'
import { instanceMemo } from './memo'

describe('instanceMemo', () => {
  it('reuses a found value until its time is up, then reads again', async () => {
    let t = 0
    const memo = instanceMemo<string, number>({ ttlMs: 1000, now: () => t })
    const read = vi.fn(async () => 7)
    expect(await memo('a', read)).toBe(7)
    t = 999
    expect(await memo('a', read)).toBe(7)
    expect(read).toHaveBeenCalledTimes(1)
    t = 1000
    expect(await memo('a', read)).toBe(7)
    expect(read).toHaveBeenCalledTimes(2)
  })

  // The review's finding: a price looked up before it existed was remembered as missing for the
  // life of the instance, so Subscribe stayed hidden after the price was made
  it('never keeps "not there": the next call asks again', async () => {
    const memo = instanceMemo<string, string>({ ttlMs: 60_000, now: () => 0 })
    const read = vi.fn<() => Promise<string | null>>().mockResolvedValueOnce(null).mockResolvedValueOnce('price_1')
    expect(await memo('k', read)).toBeNull()
    expect(await memo('k', read)).toBe('price_1')
    expect(await memo('k', read)).toBe('price_1')
    expect(read).toHaveBeenCalledTimes(2)
  })

  it('keeps each key apart, and keeps nothing from a read that throws', async () => {
    const memo = instanceMemo<boolean, string>({ ttlMs: 60_000, now: () => 0 })
    await expect(memo(true, async () => { throw new Error('Stripe is down') })).rejects.toThrow('Stripe is down')
    expect(await memo(true, async () => 'live')).toBe('live')
    expect(await memo(false, async () => 'test')).toBe('test')
    expect(await memo(true, async () => 'other')).toBe('live')
  })
})
