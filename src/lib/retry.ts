/**
 * When to try again after a failure (pure, tested): exponential backoff from `baseMin`, doubling
 * per attempt up to `maxMin`, and never later than `notAfter` when that is still ahead. Shared by
 * every job that retries on its own schedule (card sessions read back from Stripe, Stripe events
 * replayed by the tick), so each row carries its own next attempt and a failing row never holds
 * up the rows behind it.
 */
export function backoffAt(opts: { attempts: number; now: Date; baseMin: number; maxMin: number; notAfter?: Date | null }): Date {
  const exponent = Math.max(0, opts.attempts - 1)
  const minutes = Math.min(opts.baseMin * 2 ** Math.min(exponent, 16), opts.maxMin)
  const next = opts.now.getTime() + minutes * 60_000
  const cap = opts.notAfter?.getTime()
  return new Date(cap !== undefined && cap > opts.now.getTime() ? Math.min(next, cap) : next)
}
