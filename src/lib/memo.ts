/**
 * A per-instance cache for reads that are the same for everyone and change only by hand (Stripe's
 * prices and products): read once, then reused for `ttlMs`, so a change made since shows within
 * that time. Only a found value is kept: a "not there" (null) is asked again next time, so a price
 * created after the first read shows at once. A read that throws keeps nothing. Tenant data that
 * an owner's write must expire belongs in `cachedRead` (src/lib/cache.ts) instead.
 */
export function instanceMemo<K, V>(opts: { ttlMs: number; now?: () => number }) {
  const now = opts.now ?? Date.now
  const entries = new Map<K, { value: V; until: number }>()
  return async function memo(key: K, read: () => Promise<V | null>): Promise<V | null> {
    const hit = entries.get(key)
    if (hit && hit.until > now()) return hit.value
    entries.delete(key)
    const value = await read()
    if (value !== null) entries.set(key, { value, until: now() + opts.ttlMs })
    return value
  }
}
