import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
const { sendSms } = await import('./sms')

/**
 * sendSms runs after the verification code is stored, so it must never throw: it reads nothing
 * that can fail (the switch is the caller's check), only whether Twilio's keys are set.
 */
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('sendSms', () => {
  it('sends nothing without Twilio’s keys, and calls nobody', async () => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    for (const key of ['TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM']) vi.stubEnv(key, '')
    expect(await sendSms('+15005550006', 'code')).toEqual({ sent: false })
    expect(fetch).not.toHaveBeenCalled()
  })

  it('reports a failed send instead of throwing', async () => {
    vi.stubEnv('TWILIO_ACCOUNT_SID', 'AC_test')
    vi.stubEnv('TWILIO_AUTH_TOKEN', 'token_test')
    vi.stubEnv('TWILIO_FROM', '+15005550006')
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network down')))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(await sendSms('+15005550006', 'code')).toEqual({ sent: false })
  })
})
