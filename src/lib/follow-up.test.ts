import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
const { followUp } = await import('./follow-up')

describe('followUp', () => {
  it('returns what the job returns', async () => {
    expect(await followUp('ok', async () => 7, 0)).toBe(7)
  })

  it('logs a failure and returns the fallback instead of throwing', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(await followUp('email', async () => { throw new Error('db down') }, false)).toBe(false)
    expect(log).toHaveBeenCalledWith('[follow-up] email:', 'db down')
    log.mockRestore()
  })

  it('passes the failure on where the caller retries (a Stripe event)', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    await expect(followUp('email', async () => { throw new Error('db down') }, false, 'throw')).rejects.toThrow('db down')
    log.mockRestore()
  })
})
