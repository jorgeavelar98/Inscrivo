import 'server-only'
import { ActionError } from '@/lib/actions'
import { tenantHost } from '@/lib/brand'
import { maybeOne } from '@/lib/supabase/read'
import type { Db } from '@/lib/supabase/types'
import type { DomainRow } from './data'
import { loadDomainRow, settleDomain } from './reconcile'
import { getVercel } from './vercel'

/**
 * A business's own `<slug>.<root>` address is a `domains` row of kind `subdomain`, registered with
 * Vercel by the same reconciler as a custom domain (without the wildcard, `*.inscrivo.com` needs
 * Vercel-managed DNS, which isn't set up — see PLAN.md, each subdomain has to be added to the
 * project individually, or Vercel's edge answers "domain not found" before the request reaches
 * this app). Two halves, so a caller can keep each where it belongs:
 *
 * - `ensureSubdomainRow`: the row, the record that the address should be registered. Database
 *   only, so it can sit inside a creation that rolls back. Without Vercel configured (local,
 *   tests) there is nothing to register and no row is written (the local root domain, with its
 *   port, isn't even a valid hostname for the table): the tick's sweep
 *   (src/lib/domains/tick.ts) adds the rows of addresses that predate Vercel being set up.
 * - `settleSubdomain`: makes Vercel match the row. Whatever fails here, the tick finishes, so a
 *   caller that has already committed something runs it as a follow-up.
 *
 * `registerRequiredSubdomain` is both, for a rename, which must not move the business to an
 * address that doesn't work yet.
 */

/** The address's row, written if it isn't there yet (null without Vercel configured). `created` says this call made it, so a caller that then fails can take it back. */
export async function ensureSubdomainRow(admin: Db, businessId: string, slug: string): Promise<{ id: string; created: boolean } | null> {
  if (!getVercel()) return null
  const hostname = tenantHost(slug)
  const { data, error } = await admin.from('domains').upsert({ business_id: businessId, hostname, kind: 'subdomain' }, { onConflict: 'hostname', ignoreDuplicates: true }).select('id')
  if (error) throw new Error(`register subdomain: ${error.message}`)
  if (data?.length) return { id: data[0].id, created: true }
  const existing = await maybeOne(admin.from('domains').select('id').eq('hostname', hostname).maybeSingle(), 'subdomain')
  if (!existing) throw new Error('register subdomain: row vanished')
  return { id: existing.id, created: false }
}

/**
 * Makes Vercel match the address's row: nothing to do without Vercel configured (local, tests),
 * or when it is already live. `busy`: another reconcile holds the row and will finish it.
 */
export async function settleSubdomain(admin: Db, rowId: string, slug: string): Promise<'done' | 'busy'> {
  const handle = getVercel()
  if (!handle) return 'done'
  const row = await loadDomainRow(admin, rowId)
  if (!row || isLive(row)) return 'done'
  const result = await settleDomain({ handle, admin }, rowId, slug)
  return 'busy' in result ? 'busy' : 'done'
}

function isLive(row: DomainRow): boolean {
  return row.vercel_added_at !== null && row.verified_at !== null && row.misconfigured === false
}

/**
 * The row and its registration together, refusing (`subdomain_failed`, nothing kept of this call)
 * when Vercel won't take the address. Returns the id of the row this call created, if any.
 */
export async function registerRequiredSubdomain(admin: Db, businessId: string, slug: string): Promise<string | null> {
  const ensured = await ensureSubdomainRow(admin, businessId, slug)
  if (!ensured) return null
  const { id, created } = ensured
  try {
    // Busy counts as not done: the address isn't confirmed. The row stays, since whoever holds it is finishing it
    if ((await settleSubdomain(admin, id, slug)) === 'busy') throw new ActionError('subdomain_failed')
  } catch (error) {
    console.error('[domains] subdomain registration failed:', error instanceof Error ? error.message : error)
    if (created && !(error instanceof ActionError)) await admin.from('domains').delete().eq('id', id)
    throw new ActionError('subdomain_failed')
  }
  return created ? id : null
}
