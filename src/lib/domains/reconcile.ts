import 'server-only'
import { ActionError } from '@/lib/actions'
import { PLATFORM_HOSTS } from '@/lib/brand'
import { expireBusiness } from '@/lib/cache'
import { businessAddresses } from '@/lib/businesses/update'
import type { Json, TablesUpdate } from '@/lib/db/types'
import { REQUEST_MAX_MINUTES } from '@/lib/payments/hold'
import { maybeOne } from '@/lib/supabase/read'
import type { Db } from '@/lib/supabase/types'
import { DOMAIN_COLUMNS, type DomainRow } from './data'
import { domainState, isWholeDomain, nextCheckAt, ownsProjectDomain, removalSteps, type DomainChallenge, type DomainState, type DomainVerification } from './model'
import {
  addProjectDomain,
  deleteTeamDomain,
  findProjectDomain,
  getDomainConfig,
  getProjectDomain,
  isRateLimited,
  removeProjectDomain,
  verifyProjectDomain,
  type VercelHandle,
} from './vercel'

/**
 * The one place that makes Vercel match a `domains` row. The row is what should be true (this
 * hostname is on the project; or it is being removed); every caller that changes it (the owner's
 * actions, a business's own subdomain at creation or rename, the tick) records that on the row and
 * calls `settleDomain`, so adding, verifying, reading DNS/SSL and removing can't drift into several
 * slightly different versions. Nothing else talks to Vercel about a domain.
 *
 * One reconcile works on a row at a time: `settleDomain` claims it first (`claimDomain`, a lease
 * in `claimed_until`) and works on the row as it is *then*, never on a caller's earlier read. A
 * second one finds it busy and leaves it to the first or to the tick. What it writes back is
 * conditional on the claim and on the row not having been removed meanwhile, so an owner's
 * removal can't be overwritten by a check that began before it, nor a removed hostname added
 * back.
 */

export interface Reconciler {
  handle: VercelHandle
  admin: Db
}

export type DomainOutcome = { removed: true } | { removed: false; state: DomainState; columns: TablesUpdate<'domains'> }

/** Whether another live row uses the same apex, so the team's own record of it must stay. */
async function apexInUse(admin: Db, row: DomainRow): Promise<boolean> {
  const apex = row.apex_name ?? row.hostname
  const { data, error } = await admin.from('domains').select('id').neq('id', row.id).is('removed_at', null).or(`hostname.eq.${apex},hostname.like.%.${apex}`).limit(1)
  if (error) throw new Error(`domain apex in use: ${error.message}`)
  return (data?.length ?? 0) > 0
}

/** Confirms ownership if it isn't yet: verified, or the TXT challenge still to answer. Only asks while unverified. */
async function ownership(handle: VercelHandle, hostname: string, known?: { verified: boolean; verification?: DomainChallenge[] }): Promise<{ verified: boolean; challenges: DomainChallenge[] }> {
  if (known?.verified) return { verified: true, challenges: [] }
  try {
    if ((await verifyProjectDomain(handle, hostname)).verified) return { verified: true, challenges: [] }
  } catch (error) {
    // Not satisfied yet (the usual refusal): read the domain's own record for what to answer
    if (isRateLimited(error)) throw error
  }
  const current = await getProjectDomain(handle, hostname)
  return { verified: current.verified, challenges: (current.verification ?? []).map(({ type, domain, value }) => ({ type, domain, value })) }
}

/**
 * Does what the row needs, in order: take it off Vercel (removed), add it (not yet there), confirm
 * ownership (only while unverified), read DNS/SSL. Returns what to write; `applyOutcome` writes it.
 * `check_attempts` counts this check, so the wait before the next one grows (`nextCheckAt`).
 */
export async function reconcileDomain({ handle, admin }: Reconciler, row: DomainRow, now = new Date()): Promise<DomainOutcome> {
  const kind = row.kind === 'subdomain' ? 'subdomain' : 'custom'
  const rowCreatedAt = new Date(row.created_at)

  if (row.removed_at) {
    // A custom row that never recorded its add may be a hostname the platform or the team already
    // had on the project (its add was refused, or never ran): take it off only if it was this
    // row's own add that put it there, never someone else's
    if (kind === 'custom' && !row.vercel_added_at) {
      const onProject = await findProjectDomain(handle, row.hostname)
      if (!onProject || !ownsProjectDomain({ kind, rowCreatedAt, projectDomainCreatedAt: onProject.createdAt ?? null })) return { removed: true }
    }
    const steps = removalSteps({ hostname: row.hostname, apexName: row.apex_name, kind, addedByUs: row.vercel_added_at !== null, apexInUse: await apexInUse(admin, row), hosts: PLATFORM_HOSTS })
    for (const step of steps) {
      if (step.op === 'project') await removeProjectDomain(handle, step.name, { removeRedirects: step.removeRedirects })
      else await deleteTeamDomain(handle, step.name)
    }
    return { removed: true }
  }

  let added: Awaited<ReturnType<typeof addProjectDomain>>['domain'] | undefined
  let addedAt = row.vercel_added_at
  if (!addedAt) {
    const result = await addProjectDomain(handle, row.hostname)
    // Already on the project: ours only if this row's own earlier try put it there. Otherwise it is
    // a hostname someone else uses, and an owner's claim on it is refused, never adopted
    if (result.existed && !ownsProjectDomain({ kind, rowCreatedAt, projectDomainCreatedAt: result.domain.createdAt ?? null })) throw new ActionError('domain_in_use')
    added = result.domain
    // A whole domain serves and its `www` form redirects to it; a subdomain has no www
    if (kind === 'custom' && isWholeDomain(row.hostname, added.apexName)) await addProjectDomain(handle, `www.${row.hostname}`, row.hostname)
    addedAt = now.toISOString()
  }
  const apexName = added?.apexName ?? row.apex_name

  const wasVerified = row.verified_at !== null
  const { verified, challenges } = wasVerified ? { verified: true, challenges: [] } : await ownership(handle, row.hostname, added)
  // The DNS to add is wanted before ownership is confirmed too, so it is always read
  const config = await getDomainConfig(handle, row.hostname).catch((error) => {
    if (isRateLimited(error)) throw error
    return null
  })
  const misconfigured = config?.misconfigured ?? null
  const live = verified && misconfigured === false
  const attempts = row.check_attempts + 1
  const next = nextCheckAt({ live, attempts, startedAt: new Date(row.checks_started_at), now })
  const verification: DomainVerification = {
    recommendedIPv4: config?.recommendedIPv4.flatMap((r) => r.value) ?? [],
    recommendedCNAME: config?.recommendedCNAME[0]?.value ?? null,
    challenges,
  }
  return {
    removed: false,
    state: domainState({ verified, misconfigured, paused: next === null }),
    columns: {
      apex_name: apexName,
      vercel_added_at: addedAt,
      verified_at: verified ? (row.verified_at ?? now.toISOString()) : null,
      misconfigured,
      checked_at: now.toISOString(),
      check_attempts: attempts,
      checks_started_at: row.checks_started_at,
      next_check_at: next?.toISOString() ?? null,
      verification: verification as NonNullable<Json>,
    },
  }
}

// ── One reconcile per row ────────────────────────────────────────────────────────────────────────

/** How long a claim holds: the function limit, so a reconcile that is still running keeps its row, and one cut short frees it. */
const CLAIM_MS = REQUEST_MAX_MINUTES * 60_000

export interface ClaimedDomain {
  /** The row as it is now, after the claim */
  row: DomainRow
  /** The lease this claim holds: what its writes are conditional on */
  claim: string
}

/**
 * Takes the row for one reconcile: a single conditional update that succeeds only while no one
 * else holds it, and returns the row as it is at that moment, or null when it is busy (or gone).
 * `restartChecks` (an owner's "Check again") resets the backoff in the same write, so a tick that
 * is working on the row can't write its own count over it.
 */
export async function claimDomain(admin: Db, id: string, now: Date, opts: { restartChecks?: boolean } = {}): Promise<ClaimedDomain | null> {
  const claim = new Date(now.getTime() + CLAIM_MS).toISOString()
  const patch: TablesUpdate<'domains'> = { claimed_until: claim, ...(opts.restartChecks ? { check_attempts: 0, checks_started_at: now.toISOString() } : {}) }
  const { data, error } = await admin.from('domains').update(patch).eq('id', id).or(`claimed_until.is.null,claimed_until.lt.${now.toISOString()}`).select(DOMAIN_COLUMNS).maybeSingle<DomainRow>()
  if (error) throw new Error(`claim domain: ${error.message}`)
  return data ? { row: data, claim } : null
}

/** Lets go of a claim: best effort, since the lease lapses on its own. */
async function releaseDomain(admin: Db, id: string, claim: string): Promise<void> {
  const { error } = await admin.from('domains').update({ claimed_until: null }).eq('id', id).eq('claimed_until', claim)
  if (error) console.error('[domains] could not release a claim:', error.message)
}

/**
 * Writes an outcome, and flushes the cached lookups of every address the business has answered on.
 * Conditional on the claim, and (unless the row is being removed) on the row not having been
 * removed since: false means the owner's intent changed while Vercel was being asked, so nothing
 * is written, the claim is let go, and the row stays due for the tick to finish what they asked.
 */
export async function applyOutcome(admin: Db, { row, claim }: ClaimedDomain, slug: string, outcome: DomainOutcome): Promise<boolean> {
  const { data, error } = outcome.removed
    ? await admin.from('domains').delete().eq('id', row.id).eq('claimed_until', claim).select('id')
    : await admin.from('domains').update({ ...outcome.columns, claimed_until: null }).eq('id', row.id).eq('claimed_until', claim).is('removed_at', null).select('id')
  if (error) throw new Error(`save domain: ${error.message}`)
  if (!data?.length) {
    await releaseDomain(admin, row.id, claim)
    return false
  }
  await expireDomain(row, slug)
  return true
}

/**
 * Flushes what the site cached about this business's addresses. A removed domain's own hostname is
 * included explicitly (its row is gone, or about to be, so the list of current addresses no longer
 * holds it): otherwise the next business to add it would be shown this one's site until the cache
 * expired. A business's own `<slug>.<root>` rows change nothing a visitor can see.
 */
export async function expireDomain(row: Pick<DomainRow, 'business_id' | 'hostname' | 'kind'>, slug: string): Promise<void> {
  if (row.kind === 'subdomain') return
  expireBusiness(row.business_id, [row.hostname, ...(await businessAddresses(row.business_id, slug))])
}

export type SettleResult = DomainOutcome | { busy: true }

/**
 * Claims the row, reconciles it as it is now, and writes the result: what every caller does.
 * `busy` means another reconcile holds the row, or the owner's intent changed while this one ran;
 * either way the row is left for that one or for the tick, and nothing was overwritten.
 * `before` runs once the row is claimed and before any Vercel call, and may refuse (false) to
 * skip it: the tick pushes the row's next check back there, so a row cut short is behind the others.
 */
export async function settleDomain(
  rec: Reconciler,
  id: string,
  slug: string,
  opts: { now?: Date; restartChecks?: boolean; before?: (claimed: ClaimedDomain) => Promise<boolean> } = {},
): Promise<SettleResult> {
  const now = opts.now ?? new Date()
  const claimed = await claimDomain(rec.admin, id, now, { restartChecks: opts.restartChecks })
  if (!claimed) return { busy: true }
  try {
    if (opts.before && !(await opts.before(claimed))) {
      await releaseDomain(rec.admin, id, claimed.claim)
      return { busy: true }
    }
    const outcome = await reconcileDomain(rec, claimed.row, now)
    return (await applyOutcome(rec.admin, claimed, slug, outcome)) ? outcome : { busy: true }
  } catch (error) {
    await releaseDomain(rec.admin, id, claimed.claim)
    throw error
  }
}

/** The row as it is now, for a caller that found it busy and shows what the owner can see. */
export async function loadDomainRow(admin: Db, id: string): Promise<DomainRow | null> {
  return maybeOne(admin.from('domains').select(DOMAIN_COLUMNS).eq('id', id).maybeSingle<DomainRow>(), 'domain')
}
