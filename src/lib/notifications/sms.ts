import 'server-only'
import { env } from '@/lib/env'

/**
 * Sends one SMS through Twilio's REST API (no SDK). Whether SMS codes are offered at all is the
 * caller's check (phoneVerificationEnabled, read fresh before any code is stored); this only needs
 * the TWILIO_* variables, so it never fails after a code row exists. Best effort: never throws.
 *
 * Not yet exercised against a real Twilio account: the credentials haven't been provided.
 */
export async function sendSms(to: string, body: string): Promise<{ sent: boolean }> {
  if (!env.twilioConfigured()) return { sent: false }
  const { accountSid, authToken, from } = env.twilio()
  const form = new URLSearchParams({ To: to, Body: body })
  form.set(from.startsWith('MG') ? 'MessagingServiceSid' : 'From', from)
  try {
    const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(accountSid)}/Messages.json`, {
      method: 'POST',
      headers: {
        authorization: `Basic ${Buffer.from(`${accountSid}:${authToken}`).toString('base64')}`,
        'content-type': 'application/x-www-form-urlencoded',
      },
      body: form,
    })
    if (!res.ok) {
      // Twilio's error body names the problem (bad number, unverified sender) without echoing secrets
      console.error('[sms] send failed', res.status, (await res.text()).slice(0, 300))
      return { sent: false }
    }
    return { sent: true }
  } catch (error) {
    console.error('[sms] send failed', error)
    return { sent: false }
  }
}
