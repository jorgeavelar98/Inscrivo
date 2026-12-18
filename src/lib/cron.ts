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

/**
 * The one loop for a scheduled step that claims rows with a lease (reminders, billing
 * announcements): claim a small page, work on every row of it, write back, and claim the next
 * only while the run's deadline allows. A row is claimed only to be worked on, never claimed and
 * skipped, so a claim that counts an attempt counts a real try (a skipped row would burn its
 * attempts and sit leased behind rows that weren't due) and the most a run starts past its
 * deadline is one page. `work` must answer for every row it is given (write its next time, or
 * leave it leased for a later run to find) and throws only when that write failed.
 * Returns how many rows were claimed. `now` is injectable for tests.
 */
export async function drainClaimed<T>(opts: {
  deadline: Date
  page: number
  claim: (limit: number) => Promise<readonly T[]>
  work: (rows: readonly T[]) => Promise<void>
  now?: () => number
}): Promise<number> {
  const now = opts.now ?? Date.now
  let claimed = 0
  while (now() < opts.deadline.getTime()) {
    const rows = await opts.claim(opts.page)
    if (!rows.length) break
    claimed += rows.length
    await opts.work(rows)
    // A short page: nothing more was due when it was claimed
    if (rows.length < opts.page) break
  }
  return claimed
}
