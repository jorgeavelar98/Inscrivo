/**
 * Customer verification for booking: a 6-digit code sent by email (or SMS once Twilio is set up),
 * no account needed. Pure rules here (tested in verification.test.ts); the server action stores
 * hashes in booking_verifications and sets a session cookie on the tenant host.
 */
import { z } from 'zod'

export const CODE_TTL_MIN = 10
export const MAX_ATTEMPTS = 5
export const RESEND_COOLDOWN_SEC = 45
/** Codes one destination can request per hour for one business */
export const MAX_CODES_PER_HOUR = 5
/** Codes one visitor (IP) can request per hour, across addresses */
export const MAX_CODES_PER_REQUESTER_HOUR = 10
/** How long a verified customer stays verified on this device */
export const SESSION_DAYS = 7
export const SESSION_COOKIE = 'inscrivo-booker'

export type Channel = 'email' | 'sms'

/** A US-first phone parser: 10 digits (or 11 starting with 1) become +1…; a leading + is kept as E.164. */
export function toE164(phone: string): string | null {
  const trimmed = phone.trim()
  const digits = trimmed.replace(/\D/g, '')
  if (trimmed.startsWith('+')) return /^[1-9]\d{6,14}$/.test(digits) ? `+${digits}` : null
  if (digits.length === 10) return `+1${digits}`
  if (digits.length === 11 && digits.startsWith('1')) return `+${digits}`
  return null
}

export const destinationSchema = z.discriminatedUnion('channel', [
  z.object({ channel: z.literal('email'), destination: z.string().trim().toLowerCase().email().max(320) }),
  z.object({
    channel: z.literal('sms'),
    destination: z.string().transform((v, ctx) => {
      const e164 = toE164(v)
      if (!e164) ctx.addIssue({ code: 'custom', message: 'phone' })
      return e164 ?? ''
    }),
  }),
])

/** A 6-digit code from a random integer in [0, 1e6). */
export function formatCode(n: number): string {
  return String(Math.floor(n) % 1_000_000).padStart(6, '0')
}

/** The code's hash is bound to its destination, so a code can't be replayed for another address. */
export function codeHashInput(destination: string, code: string): string {
  return `${destination}:${code}`
}

export type SendCheck = { ok: true } | { ok: false; reason: 'cooldown' | 'too_many' }

/** May another code be sent? `recent`: creation times of this destination's codes in the last hour. */
export function canSendCode(recent: Date[], now: Date): SendCheck {
  const lastHour = recent.filter((d) => now.getTime() - d.getTime() < 3_600_000)
  if (lastHour.length >= MAX_CODES_PER_HOUR) return { ok: false, reason: 'too_many' }
  const latest = Math.max(0, ...lastHour.map((d) => d.getTime()))
  if (latest && now.getTime() - latest < RESEND_COOLDOWN_SEC * 1000) return { ok: false, reason: 'cooldown' }
  return { ok: true }
}

export interface PendingCode {
  attempts: number
  expiresAt: Date
  verifiedAt: Date | null
}

export type CodeCheck = 'ok' | 'wrong' | 'expired' | 'locked' | 'used'

/** The verdict for one attempt at the latest code (`matches`: the hash compared equal). */
export function checkCode(pending: PendingCode | null, matches: boolean, now: Date): CodeCheck {
  if (!pending) return 'expired'
  if (pending.verifiedAt) return 'used'
  if (pending.attempts >= MAX_ATTEMPTS) return 'locked'
  if (pending.expiresAt.getTime() <= now.getTime()) return 'expired'
  return matches ? 'ok' : 'wrong'
}

/** Masks an address for display after sending: j•••@example.com, •••• 2030 */
export function maskDestination(channel: Channel, destination: string): string {
  if (channel === 'sms') return `•••• ${destination.slice(-4)}`
  const [user, domain] = destination.split('@')
  return `${user.slice(0, 1)}•••@${domain}`
}
