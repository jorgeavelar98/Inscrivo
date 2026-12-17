'use server'

import { z } from 'zod'
import { requireBusinessAccess } from '@/lib/auth/access'
import { ActionError, check, parseInput, runAction } from '@/lib/actions'
import { actorOf, recordActivity } from '@/lib/activity'
import { checkSlugAvailability } from '@/lib/businesses/actions'
import { PLATFORM_HOSTS } from '@/lib/brand'
import { expireBusiness } from '@/lib/cache'
import { createAdminClient } from '@/lib/supabase/admin'
import type { Db } from '@/lib/supabase/types'
import { DOMAIN_COLUMNS, loadCustomDomain, toDomainView, type DomainRow } from './data'
import { normalizeDomainInput, type DomainState } from './model'
import { expireDomain, loadDomainRow, settleDomain, type Reconciler } from './reconcile'
import { registerRequiredSubdomain } from './subdomains'
import { getVercel } from './vercel'
import { businessAddresses } from '@/lib/businesses/update'

/**
 * Website → Domains: a business's own address (its subdomain or a custom domain it brings),
 * gated as two different things — renaming the free `<slug>.<root>` address is the `domains`
 * feature (`domains:manage`, every plan), bringing a domain is the `customDomain` feature (also
 * the entitlement of that name). Every write goes through the admin client (`domains` has no member write policy, same
 * as calendar feeds and team invites). Each action records what it wants on the row and calls
 * `settleDomain` (src/lib/domains/reconcile.ts), the one place that talks to Vercel and flushes
 * the cached address lookups, so a removed hostname is flushed too.
 */

const businessIdSchema = z.string().uuid()
const scopeSchema = z.object({ businessId: businessIdSchema, domainId: z.string().uuid() })

const addSchema = z.object({ businessId: businessIdSchema, hostname: z.string().trim().min(1).max(253) })

function reconciler(admin: Db): Reconciler {
  const handle = getVercel()
  if (!handle) throw new ActionError('domains_unavailable')
  return { handle, admin }
}

/**
 * Takes a domain that couldn't be set up away again: marked removed, then taken off Vercel now
 * (whatever of it got there), and left for the tick to finish if that fails too. Never throws.
 */
async function discardDomain(rec: Reconciler, row: DomainRow, slug: string) {
  const { error } = await rec.admin.from('domains').update({ removed_at: new Date().toISOString(), next_check_at: new Date().toISOString(), is_primary: false }).eq('id', row.id)
  if (error) console.error('[domains] could not mark a failed domain removed:', error.message)
  try {
    await settleDomain(rec, row.id, slug)
  } catch (e) {
    console.error('[domains] cleaning up a failed domain, the tick will retry:', e instanceof Error ? e.message : e)
  }
}

/** Adds a domain: a whole domain (served, with `www` redirecting to it) or a subdomain of one the owner keeps elsewhere. */
export async function addDomain(input: unknown) {
  return runAction<{ id: string }>(async () => {
    const { businessId, hostname: raw } = parseInput(addSchema, input)
    const ctx = await requireBusinessAccess(businessId, { feature: 'customDomain' })
    const admin = createAdminClient()
    const rec = reconciler(admin)
    const normalized = normalizeDomainInput(raw, PLATFORM_HOSTS)
    if ('problem' in normalized) throw new ActionError('invalid', undefined, { hostname: [normalized.problem] })
    const { hostname } = normalized

    const row = check(await admin.from('domains').insert({ business_id: businessId, hostname, kind: 'custom' }).select(DOMAIN_COLUMNS).single<DomainRow>(), 'add domain')
    try {
      // Busy only if the tick took the new row first: it finishes the add, so the owner sees the same result
      await settleDomain(rec, row.id, ctx.business.slug)
    } catch (error) {
      // Vercel refused it (malformed, or already claimed by another Vercel project): don't leave a
      // row the owner can see but can't act on, nor half of it on Vercel.
      await discardDomain(rec, row, ctx.business.slug)
      throw error instanceof ActionError ? error : new ActionError('invalid', error instanceof Error ? error.message : 'Vercel refused this domain')
    }
    await recordActivity(businessId, actorOf(ctx), 'domains.add', { hostname })
    return { id: row.id }
  })
}

/**
 * "Check again": looks at a domain against Vercel now, and starts its scheduled checks over (a
 * domain the tick gave up on after CHECK_WINDOW_DAYS is resumed this way).
 */
export async function refreshDomain(input: unknown) {
  return runAction<{ state: DomainState }>(async () => {
    const { businessId, domainId } = parseInput(scopeSchema, input)
    const ctx = await requireBusinessAccess(businessId, { feature: 'customDomain' })
    const admin = createAdminClient()
    const rec = reconciler(admin)
    const row = await loadCustomDomain(admin, businessId, domainId)
    const outcome = await settleDomain(rec, row.id, ctx.business.slug, { restartChecks: true })
    if ('busy' in outcome) {
      // Another check holds it (or the owner's own removal won): show what the row says now
      const current = await loadDomainRow(admin, row.id)
      if (!current || current.removed_at) throw new ActionError('not_found')
      return { state: toDomainView(current).state }
    }
    if (outcome.removed) throw new ActionError('not_found')
    return { state: outcome.state }
  })
}

/** Swaps which verified domain is primary (links in emails, the dashboard's "Preview site"). */
export async function setPrimaryDomain(input: unknown) {
  return runAction(async () => {
    const { businessId, domainId } = parseInput(scopeSchema, input)
    const ctx = await requireBusinessAccess(businessId, { feature: 'customDomain' })
    const admin = createAdminClient()
    const row = await loadCustomDomain(admin, businessId, domainId)
    if (!row.verified_at) throw new ActionError('not_available')
    // domains_one_primary is a partial unique index, not deferrable: clear before setting, in two
    // statements. A read in the gap between them falls back to the subdomain, which always works.
    const { error: clearError } = await admin.from('domains').update({ is_primary: false }).eq('business_id', businessId).eq('is_primary', true)
    if (clearError) throw new Error(`clear primary domain: ${clearError.message}`)
    const { error } = await admin.from('domains').update({ is_primary: true }).eq('id', domainId)
    if (error) throw new Error(`set primary domain: ${error.message}`)
    await recordActivity(businessId, actorOf(ctx), 'domains.primary', { hostname: row.hostname })
    await expireDomain(row, ctx.business.slug)
    return null
  })
}

/** Removes a domain: marked at once (the site stops answering on it), then taken off Vercel; the tick finishes it if a call fails. */
export async function removeDomain(input: unknown) {
  return runAction(async () => {
    const { businessId, domainId } = parseInput(scopeSchema, input)
    const ctx = await requireBusinessAccess(businessId, { feature: 'customDomain' })
    const admin = createAdminClient()
    const row = await loadCustomDomain(admin, businessId, domainId)
    const marked = { removed_at: new Date().toISOString(), next_check_at: new Date().toISOString(), check_attempts: 0, checks_started_at: new Date().toISOString(), is_primary: false }
    const { error: markError } = await admin.from('domains').update(marked).eq('id', domainId)
    if (markError) throw new Error(`mark domain removed: ${markError.message}`)
    await expireDomain(row, ctx.business.slug)
    const handle = getVercel()
    if (handle) {
      try {
        // Busy: a check was working on it. It stays marked removed and due, so the tick finishes it
        await settleDomain({ handle, admin }, row.id, ctx.business.slug)
      } catch (error) {
        // Stays marked removed; the tick retries the Vercel calls and deletes the row then.
        console.error('[domains] remove from Vercel failed, will retry:', error instanceof Error ? error.message : error)
      }
    }
    await recordActivity(businessId, actorOf(ctx), 'domains.remove', { hostname: row.hostname })
    return null
  })
}

const renameSchema = z.object({ businessId: businessIdSchema, slug: z.string().trim().toLowerCase() })

/**
 * Renames the business's free `<slug>.<root>` address. The new address is registered with Vercel
 * *first*, and the rename is refused (`subdomain_failed`, nothing changed) if that fails: the old
 * address redirects to the new one, so moving first would send every visitor to an address Vercel
 * doesn't answer on. Members have no grant on `businesses.slug` (see the hardening migration), so
 * the slug is written with the service role; `businesses_track_slug` records the old slug, and
 * resolveTenant / getBusinessContext 301 it to the new one forever. The old slug's row stays, so
 * it stays registered and keeps serving that redirect. Only `domains:manage` — every plan can
 * rename its own subdomain, no entitlement needed.
 */
export async function renameSlug(input: unknown) {
  return runAction<{ slug: string }>(async () => {
    const { businessId, slug } = parseInput(renameSchema, input)
    const ctx = await requireBusinessAccess(businessId, { feature: 'domains' })
    if (slug === ctx.business.slug) return { slug }
    if ((await checkSlugAvailability(slug)) !== 'available') throw new ActionError('slug_taken', undefined, { slug: ['taken'] })
    const admin = createAdminClient()
    const createdRow = await registerRequiredSubdomain(admin, businessId, slug)
    const { error } = await admin.from('businesses').update({ slug }).eq('id', businessId)
    if (error) {
      if (createdRow) await admin.from('domains').delete().eq('id', createdRow)
      throw new Error(`rename slug: ${error.message}`)
    }
    await recordActivity(businessId, actorOf(ctx), 'domains.rename_slug', { from: ctx.business.slug, to: slug })
    expireBusiness(businessId, [ctx.business.slug, ...(await businessAddresses(businessId, slug))])
    return { slug }
  })
}
