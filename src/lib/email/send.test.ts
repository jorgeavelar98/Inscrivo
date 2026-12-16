import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * What sendEmail tells the outbox: only "no email service here" (outside production) stops it.
 * Every Resend error is retried, because Resend's validation_error covers account problems that
 * a fix makes sendable again (https://resend.com/docs/api-reference/errors).
 */
const resend = vi.hoisted(() => ({ send: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('resend', () => ({ Resend: class { emails = { send: resend.send } } }))

const { sendEmail } = await import('./send')
const email = { to: 'customer@example.com', subject: 'Booking confirmed', html: '<p>Hi</p>', text: 'Hi' }

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'info').mockImplementation(() => {})
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  resend.send.mockReset()
})

describe('sendEmail', () => {
  it('retries every Resend error, account problems included', async () => {
    vi.stubEnv('RESEND_API_KEY', 're_test_unused')
    for (const [name, message] of [
      ['validation_error', 'The example.com domain is not verified. Please, add and verify your domain.'],
      ['validation_error', 'You can only send testing emails to your own email address.'],
      ['daily_quota_exceeded', 'You have reached your daily email sending quota.'],
      ['application_error', 'An unexpected error occurred.'],
    ]) {
      resend.send.mockResolvedValueOnce({ data: null, error: { name, message } })
      expect(await sendEmail(email)).toEqual({ sent: false })
    }
    resend.send.mockRejectedValueOnce(new Error('network down'))
    expect(await sendEmail(email)).toEqual({ sent: false })
    resend.send.mockResolvedValueOnce({ data: { id: 'em_1' }, error: null })
    expect(await sendEmail(email)).toEqual({ sent: true })
  })

  it('stops only when there is no email service, and keeps retrying in production until one is set', async () => {
    vi.stubEnv('RESEND_API_KEY', '')
    vi.stubEnv('MAILPIT_URL', '')
    vi.stubEnv('NODE_ENV', 'development')
    expect(await sendEmail(email)).toEqual({ sent: false, permanent: true })
    vi.stubEnv('NODE_ENV', 'production')
    expect(await sendEmail(email)).toEqual({ sent: false, permanent: false })
  })
})
