import { describe, expect, it } from 'vitest'
import { cronAuthorized } from './cron'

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
