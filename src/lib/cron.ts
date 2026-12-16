import { timingSafeEqual } from 'node:crypto'

/**
 * Scheduled routes are public URLs: they run only for `Authorization: Bearer <CRON_SECRET>`, which
 * Vercel sends to schedule path targets. Without a secret of at least 16 characters, nothing runs.
 */
export function cronAuthorized(header: string | null, secret: string | null): boolean {
  if (!secret || secret.length < 16 || !header) return false
  const given = Buffer.from(header)
  const expected = Buffer.from(`Bearer ${secret}`)
  return given.length === expected.length && timingSafeEqual(given, expected)
}

/**
 * How long one run of the scheduled tick may keep starting work: every step stops taking new rows
 * after this (the rows it didn't reach stay due, first in line next time), so the run ends inside
 * the function limit (300 s on Vercel) even when Stripe or the email service is slow. A row's own
 * calls take at most about a minute (Stripe: a 20 s timeout and two retries).
 */
export const TICK_BUDGET_MS = 3 * 60_000

/** When a tick starting now stops starting work */
export function tickDeadline(now = Date.now()): Date {
  return new Date(now + TICK_BUDGET_MS)
}
