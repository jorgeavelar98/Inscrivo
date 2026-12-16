/**
 * Whether Stripe clearly refused a request, so nothing happened and it is safe to treat it as
 * failed (pure, tested). Only an answer in the 4xx range counts (invalid request, card,
 * permission, authentication, rate limit, idempotency), except 409: another request with the same
 * idempotency key is still running. A lost connection, a timeout or a 5xx may have gone through at
 * Stripe, so the caller must find out later instead of assuming it failed.
 */
export function stripeRefused(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false
  const status = (error as { statusCode?: unknown }).statusCode
  return typeof status === 'number' && status >= 400 && status < 500 && status !== 409
}
