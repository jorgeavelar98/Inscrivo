import { describe, expect, it } from 'vitest'
import { MAX_ATTEMPTS, canSendCode, checkCode, codeHashInput, destinationSchema, formatCode, maskDestination, toE164 } from './verification'

const NOW = new Date('2027-03-08T16:00:00Z')
const ago = (sec: number) => new Date(NOW.getTime() - sec * 1000)

describe('verification', () => {
  it('normalizes US phones to E.164 and keeps international ones', () => {
    expect(toE164('(555) 010-2030')).toBe('+15550102030')
    expect(toE164('1-555-010-2030')).toBe('+15550102030')
    expect(toE164('+52 55 1234 5678')).toBe('+525512345678')
    expect(toE164('12345')).toBeNull()
    expect(toE164('+0123')).toBeNull()
  })

  it('validates and lowercases destinations', () => {
    expect(destinationSchema.parse({ channel: 'email', destination: ' Ana@Example.COM ' })).toEqual({ channel: 'email', destination: 'ana@example.com' })
    expect(destinationSchema.parse({ channel: 'sms', destination: '555 010 2030' })).toEqual({ channel: 'sms', destination: '+15550102030' })
    expect(destinationSchema.safeParse({ channel: 'sms', destination: 'call me' }).success).toBe(false)
    expect(destinationSchema.safeParse({ channel: 'email', destination: 'nope' }).success).toBe(false)
  })

  it('formats 6-digit codes and binds them to the destination', () => {
    expect(formatCode(42)).toBe('000042')
    expect(formatCode(999_999)).toBe('999999')
    expect(codeHashInput('a@b.co', '123456')).not.toBe(codeHashInput('c@d.co', '123456'))
  })

  it('throttles resends and hourly volume', () => {
    expect(canSendCode([], NOW)).toEqual({ ok: true })
    expect(canSendCode([ago(10)], NOW)).toEqual({ ok: false, reason: 'cooldown' })
    expect(canSendCode([ago(60)], NOW)).toEqual({ ok: true })
    expect(canSendCode([ago(100), ago(200), ago(300), ago(400), ago(500)], NOW)).toEqual({ ok: false, reason: 'too_many' })
    expect(canSendCode([ago(3700), ago(3800), ago(3900), ago(4000), ago(4100)], NOW)).toEqual({ ok: true })
  })

  it('checks a code: right, wrong, expired, locked, already used', () => {
    const pending = { attempts: 0, expiresAt: new Date(NOW.getTime() + 60_000), verifiedAt: null }
    expect(checkCode(pending, true, NOW)).toBe('ok')
    expect(checkCode(pending, false, NOW)).toBe('wrong')
    expect(checkCode({ ...pending, expiresAt: NOW }, true, NOW)).toBe('expired')
    expect(checkCode({ ...pending, attempts: MAX_ATTEMPTS }, true, NOW)).toBe('locked')
    expect(checkCode({ ...pending, verifiedAt: ago(5) }, true, NOW)).toBe('used')
    expect(checkCode(null, true, NOW)).toBe('expired')
  })

  it('masks what it shows back', () => {
    expect(maskDestination('email', 'ana@example.com')).toBe('a•••@example.com')
    expect(maskDestination('sms', '+15550102030')).toBe('•••• 2030')
  })
})
