import 'server-only'
import { Resend } from 'resend'
import { env } from '@/lib/env'
import { addressOf, emailSender } from './address'
import { PLATFORM } from '@/lib/brand'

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
 * Local development only: hands the message to the local stack's Mailpit (its send API), so codes
 * and confirmations can be read at MAILPIT_URL like Supabase's own sign-in mail.
 */
async function sendToMailpit(base: string, email: OutgoingEmail): Promise<{ sent: boolean }> {
  try {
    const res = await fetch(`${base.replace(/\/$/, '')}/api/v1/send`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        From: { Email: addressOf(PLATFORM.email.from), Name: email.businessName ?? PLATFORM.name },
        To: [{ Email: email.to }],
        ...(email.replyTo ? { ReplyTo: [{ Email: email.replyTo }] } : {}),
        Subject: email.subject,
        HTML: email.html,
        Text: email.text,
      }),
    })
    if (!res.ok) console.error('[email] mailpit', res.status, await res.text())
    return { sent: res.ok }
  } catch (error) {
    console.error('[email] mailpit', error)
    return { sent: false }
  }
}

/**
 * Sends one email through Resend. Best effort: it never throws, and reports whether the message
 * was handed off, so callers can fall back (e.g. show a copyable invite link) or retry (the
 * outbox). Without RESEND_API_KEY (local dev) it goes to Mailpit when MAILPIT_URL is set, and is
 * only logged otherwise. `permanent`: sending it again can't help, so the outbox stops. That is
 * only "no email service here" outside production. Every Resend error is retried: its
 * validation_error covers a bad field and account problems alike (an unverified domain, testing
 * mode, a revoked key), which a fix makes sendable again, and the outbox caps the retries anyway.
 */
export async function sendEmail(email: OutgoingEmail): Promise<{ sent: boolean; permanent?: boolean }> {
  const key = env.resendApiKey()
  if (!key) {
    const mailpit = process.env.NODE_ENV !== 'production' ? process.env.MAILPIT_URL : undefined
    if (mailpit) return sendToMailpit(mailpit, email)
    console.info(`[email] RESEND_API_KEY unset; not sending "${email.subject}" to ${email.to}`)
    // In production a missing key is a setup problem: once it's set, the outbox's retries send
    return { sent: false, permanent: process.env.NODE_ENV !== 'production' }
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
      console.error('[email] send failed', error.name, error.message)
      return { sent: false }
    }
    return { sent: true }
  } catch (error) {
    console.error('[email] send failed', error)
    return { sent: false }
  }
}
