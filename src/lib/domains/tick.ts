import 'server-only'
import { PLATFORM } from '@/lib/brand'
import { createAdminClient } from '@/lib/supabase/admin'
import type { Db } from '@/lib/supabase/types'
import { DOMAIN_COLUMNS, type DomainRow } from './data'
import { nextCheckAt } from './model'
import { settleDomain, type ClaimedDomain } from './reconcile'
import { getVercel, isRateLimited } from './vercel'

/**
 * At most this many rows per run, so a run with many domains still finishes inside the deadline,
 * and the adds a backfill makes stay under Vercel's 100 per hour per team (12 runs an hour).
 */
const BATCH = 8

/**
 * Gives every address that has none a `subdomain` row, so the reconciler registers it: a business
 * created before subdomains had rows, one whose registration never happened, an old slug. The list
 * comes from the database (`missing_subdomains`), so it needs no pass over every business here.
 */
async function sweepSubdomains(admin: Db, now: Date): Promise<void> {
  const { data, error } = await admin.rpc('missing_subdomains', { p_root: PLATFORM.rootDomain, p_limit: BATCH })
  if (error) throw new Error(`missing subdomains: ${error.message}`)
  if (!data?.length) return
  const { error: insertError } = await admin.from('domains').upsert(
    // Due now, so the same run registers them (the column's default would be a moment after `now`)
    data.map((d) => ({ business_id: d.business_id, hostname: d.hostname, kind: 'subdomain', next_check_at: now.toISOString() })),
    { onConflict: 'hostname', ignoreDuplicates: true },
  )
  if (insertError) throw new Error(`insert subdomains: ${insertError.message}`)
}

/**
 * Pushes a claimed row's next check back (and counts it) *before* its Vercel calls: a row cut
 * short is behind the others next time, and one that keeps failing past the check window stops
 * being asked about, like any other. Conditional on the claim and on the row being as removed (or
 * not) as it was claimed, so an owner's removal that landed since is not pushed back behind a
 * backoff: false skips the row, which stays due.
 */
async function pushBack(admin: Db, { row, claim }: ClaimedDomain, now: Date): Promise<boolean> {
  const attempts = row.check_attempts + 1
  const push = nextCheckAt({ live: false, removing: row.removed_at !== null, attempts, startedAt: new Date(row.checks_started_at), now })
  const update = admin.from('domains').update({ next_check_at: push?.toISOString() ?? null, check_attempts: attempts }).eq('id', row.id).eq('claimed_until', claim)
  const { data, error } = await (row.removed_at ? update.not('removed_at', 'is', null) : update.is('removed_at', null)).select('id')
  if (error) throw new Error(`push back domain: ${error.message}`)
  return (data?.length ?? 0) > 0
}

/**
 * The tick's domains step (src/app/api/cron/tick/route.ts): makes Vercel match every row that is
 * due (`settleDomain`, the same code the dashboard's own actions run), whatever it needs — a
 * hostname still to add, ownership still to confirm, DNS still to arrive, a removal still to
 * finish. Each row backs off on its own (`nextCheckAt`) and is pushed back *before* its Vercel
 * calls, so a slow or failing one never crowds out the others; a live domain, or one still not
 * live after the check window, has no next check at all, so what the step does is bounded by
 * what is actually changing, not by how many domains exist. A "slow down" from Vercel ends the
 * run: the rest stay due for the next one.
 */
export async function reconcileDomains(now: Date, opts: { deadline: Date }): Promise<{ checked: number; removed: number; failed: number }> {
  const handle = getVercel()
  if (!handle) return { checked: 0, removed: 0, failed: 0 }
  const admin = createAdminClient()
  let checked = 0
  let removed = 0
  let failed = 0

  await sweepSubdomains(admin, now)
  const { data, error } = await admin
    .from('domains')
    .select(`${DOMAIN_COLUMNS}, businesses(slug)`)
    .not('next_check_at', 'is', null)
    .lte('next_check_at', now.toISOString())
    // Not the rows another reconcile holds right now: they would only crowd the batch
    .or(`claimed_until.is.null,claimed_until.lt.${now.toISOString()}`)
    .order('next_check_at')
    .limit(BATCH)
  if (error) throw new Error(`due domains: ${error.message}`)

  for (const due of data ?? []) {
    if (Date.now() > opts.deadline.getTime()) break
    const { businesses, ...row } = due as DomainRow & { businesses: { slug: string } | null }
    const slug = businesses?.slug ?? ''
    try {
      const result = await settleDomain({ handle, admin }, row.id, slug, { now, before: (claimed) => pushBack(admin, claimed, now) })
      // Busy: another reconcile holds the row, or the owner's intent changed under this one. It is
      // left as it is, still due, for whoever holds it or the next run
      if ('busy' in result) continue
      if (result.removed) removed++
      else checked++
    } catch (error) {
      console.error('[domains] reconcile failed for', row.hostname, ':', error instanceof Error ? error.message : error)
      failed++
      if (isRateLimited(error)) break
    }
  }

  return { checked, removed, failed }
}
