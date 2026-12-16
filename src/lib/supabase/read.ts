/**
 * A read of at most one row (a query ending in `.maybeSingle()`): the row, or null only when there
 * is none. A read that failed throws, so it is never taken for "none": callers decide things on that
 * null (a link that opens nothing, a hold released, an email dropped, a Stripe event finished as not
 * ours), and a database hiccup must not decide them. ESLint requires it in the payment, booking,
 * email and business code (eslint.config.mjs, ONE_ROW_READS).
 */
export async function maybeOne<R extends { data: unknown; error: { message: string } | null }>(query: PromiseLike<R>, what: string): Promise<R['data']> {
  const { data, error } = await query
  if (error) throw new Error(`${what}: ${error.message}`)
  return data
}
