import 'server-only'
import { Resend } from 'resend'
import { env } from '@/lib/env'
import { emailSender } from './address'

export interface OutgoingEmail {
  to: string
  subject: string
  html: string
  text: string
  /** Shown as the sender's name ("<business> via <platform>") */
  businessName?: string | null
  replyTo?: string | null
}

/**
 * Sends one email through Resend. Best effort: it never throws, and reports whether the message
 * was handed off, so callers can fall back (e.g. show a copyable invite link). Without
 * RESEND_API_KEY (local dev) it logs the subject and recipient instead.
 */
export async function sendEmail(email: OutgoingEmail): Promise<{ sent: boolean }> {
  const key = env.resendApiKey()
  if (!key) {
    console.info(`[email] RESEND_API_KEY unset; not sending "${email.subject}" to ${email.to}`)
    return { sent: false }
  }
  try {
    const { error } = await new Resend(key).emails.send({
      from: emailSender(email.businessName),
      to: email.to,
      subject: email.subject,
      html: email.html,
      text: email.text,
      ...(email.replyTo ? { replyTo: email.replyTo } : {}),
    })
    if (error) {
      console.error('[email] send failed', error.message)
      return { sent: false }
    }
    return { sent: true }
  } catch (error) {
    console.error('[email] send failed', error)
    return { sent: false }
  }
}
