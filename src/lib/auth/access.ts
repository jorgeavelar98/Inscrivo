import 'server-only'
import { cache } from 'react'
import { notFound, redirect } from 'next/navigation'
import type { User } from '@supabase/supabase-js'
import { createAdminClient } from '@/lib/supabase/admin'
import { createClient } from '@/lib/supabase/server'
import type { Db } from '@/lib/supabase/types'
import { BUSINESS_COLUMNS, toBusiness, type Business } from '@/lib/businesses/model'
import { parseBrand } from '@/lib/branding/schema'
import { mediaUrl } from '@/lib/media'
import { hasPermission, isRole, type Permission, type Role } from '@/lib/rbac'
import { ActionError } from '@/lib/actions'
import { isOperator } from '@/lib/operator-auth'
import { actorOf, recordActivity } from '@/lib/activity'
import type { AccessVia } from '@/lib/team/rules'
import { getBookingOffers } from '@/lib/booking/dashboard'
import { isLocked, lockRefuses } from '@/lib/billing/lock'
import { FEATURES, featureAllowed, featureGranted, featureNeedsOffers, type Feature } from '@/lib/features'
import { getUser, requireUser } from './session'

export type { AccessVia } from '@/lib/team/rules'

export interface Membership {
  businessId: string
  role: Role
  slug: string
  name: string
  vertical: string
  /** For the business switcher: logo URL, or the brand color for a monogram */
  logoUrl: string | null
  color: string
}

/** Every business the user belongs to, oldest first. */
export const getMemberships = cache(async (userId: string): Promise<Membership[]> => {
  const { data, error } = await createAdminClient()
    .from('business_members')
    .select('role, business_id, businesses(slug, name, vertical, brand, created_at)')
    .eq('user_id', userId)
    .eq('status', 'active')
  if (error) throw new Error(`memberships: ${error.message}`)
  return (data ?? [])
    .flatMap((m) => {
      const b = m.businesses as { slug: string; name: string; vertical: string; brand: unknown; created_at: string } | null
      if (!b || !isRole(m.role)) return []
      const brand = parseBrand(b.brand, b.vertical)
      const membership = { businessId: m.business_id, role: m.role, slug: b.slug, name: b.name, vertical: b.vertical, logoUrl: mediaUrl(brand.logo), color: brand.palette.primary }
      return [{ m: membership, createdAt: b.created_at }]
    })
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .map((x) => x.m)
})

/**
 * Platform operators (OPERATOR_EMAILS) can open any business's dashboard to help its owner. They
 * act as an admin: everything except deleting the business. Members always use their own role.
 */
export const OPERATOR_ROLE: Role = 'admin'

export interface BusinessContext {
  user: User
  business: Business
  role: Role
  /** 'operator' when a platform operator is working in someone else's business (support mode) */
  via: AccessVia
  /**
   * The client to read and write this business's data with. Members get their session client, so
   * RLS applies on top of the permission checks; operators get the service-role client, because
   * RLS only knows members. Use this instead of creating a client.
   */
  db: Db
  can: (permission: Permission) => boolean
  /**
   * The full check for a gated dashboard feature (permission, entitlement, and what the business
   * offers; see src/lib/features.ts). Booking offers are fetched at most once per context, and
   * only for a feature that declares one, so a page that names no feature costs nothing extra.
   * `permission` stands in for the feature's own, for an action whose permission varies.
   */
  allows: (feature: Feature, permission?: Permission) => Promise<boolean>
}

/**
 * Builds `allows` once resolution knows the role and business; shared by both entry points below.
 * The check itself is `featureGranted` / `featureAllowed` (src/lib/features.ts), the one place
 * permission, entitlement and what the business offers are decided, so the nav, pages and actions
 * can't drift. Only the offers query is lazy: a feature that fails its permission or entitlement,
 * or declares no `needs` (settings, catalog, hours…), never pays for it.
 */
function allowsFor(role: Role, business: Business, db: Db): BusinessContext['allows'] {
  let offers: ReturnType<typeof getBookingOffers> | null = null
  return async (feature, permission) => {
    const base = { role, entitlements: business.grants }
    if (!featureGranted(feature, base, permission)) return false
    if (!featureNeedsOffers(feature)) return true
    offers ??= getBookingOffers(db, business.id)
    return featureAllowed(feature, { ...base, offers: await offers }, permission)
  }
}

async function resolveAccess(userId: string, businessId: string): Promise<{ role: Role; via: AccessVia } | null> {
  const membership = (await getMemberships(userId)).find((m) => m.businessId === businessId)
  if (membership) return { role: membership.role, via: 'member' }
  if (await isOperator()) return { role: OPERATOR_ROLE, via: 'operator' }
  return null
}

/**
 * One client per request and access mode, so per-request caches keyed on it (getBookingOffers)
 * are shared by the layouts and the page, which call getBusinessContext with different paths.
 */
const clientFor = cache(async (via: AccessVia): Promise<Db> => {
  return via === 'operator' ? createAdminClient() : await createClient()
})

/**
 * For dashboard pages under /[biz]: the signed-in member's (or operator's) view of that business.
 * Redirects to sign-in, follows renamed slugs, and 404s for everyone else.
 */
export const getBusinessContext = cache(async (slug: string, path = ''): Promise<BusinessContext> => {
  const supabase = createAdminClient()
  // In parallel: nothing about the business is returned before the user is known to have access
  const [user, { data: row }] = await Promise.all([
    requireUser(`/${slug}${path}`),
    supabase.from('businesses').select(BUSINESS_COLUMNS).eq('slug', slug).maybeSingle(),
  ])
  if (!row) {
    const { data: old } = await supabase.from('business_slug_history').select('businesses(slug)').eq('old_slug', slug).maybeSingle()
    const current = (old?.businesses as { slug: string } | null)?.slug
    if (current) redirect(`/${current}${path}`)
    notFound()
  }
  const access = await resolveAccess(user.id, row.id)
  if (!access) notFound()
  const { role, via } = access
  const business = toBusiness(row)
  const db = await clientFor(via)
  return { user, business, role, via, db, can: (p) => hasPermission(role, p), allows: allowsFor(role, business, db) }
})

/**
 * What an action requires of the caller: one permission, or a whole gated feature
 * (src/lib/features.ts), with `permission` replacing the feature's own for an action whose
 * permission varies (confirm vs cancel). `whileLocked` marks the few actions a business whose
 * subscription lapsed may still take (refunds: see lockRefuses); every other action is refused
 * with `locked` once the business is locked.
 */
export type AccessGate = Permission | { feature: Feature; permission?: Permission } | { permission: Permission; whileLocked: true }

/**
 * For dashboard pages that belong to a gated feature: `getBusinessContext`, then a 404 unless the
 * feature is allowed (permission, entitlement, and what the business offers). The page names the
 * feature once instead of repeating the check, the same way an action does with `{ feature }`.
 */
export async function getFeatureContext(slug: string, path: string, feature: Feature): Promise<BusinessContext> {
  const ctx = await getBusinessContext(slug, path)
  if (!(await ctx.allows(feature))) notFound()
  return ctx
}

/**
 * Which of `features` the caller may use: what a tabbed section's layout passes to its tab bar
 * (`GatedSectionTabs`), so the tabs, their pages and their actions all ask `ctx.allows`.
 */
export async function allowedFeatures(ctx: Pick<BusinessContext, 'allows'>, features: readonly Feature[]): Promise<Feature[]> {
  const flags = await Promise.all(features.map((f) => ctx.allows(f)))
  return features.filter((_, i) => flags[i])
}

/**
 * For server actions: the caller must be an active member of `businessId` who passes `gate`, or a
 * platform operator. The gate is required, so an action can't forget it: a permission, or
 * `{ feature }` for a gated feature (permission, then entitlement and offers: `forbidden` for the
 * first, `not_available` for the rest). Every operator call is written to the business's activity
 * log, whichever gate it passed. Throws ActionError so runAction() turns it into a result.
 */
export async function requireBusinessAccess(businessId: string, gate: AccessGate): Promise<BusinessContext> {
  // In parallel: the business row is only used once access is confirmed below
  const [user, { data: row }] = await Promise.all([
    getUser(),
    createAdminClient().from('businesses').select(BUSINESS_COLUMNS).eq('id', businessId).maybeSingle(),
  ])
  if (!user) throw new ActionError('unauthenticated')
  const access = await resolveAccess(user.id, businessId)
  if (!access) throw new ActionError('forbidden')
  const { role, via } = access
  if (!row) throw new ActionError('not_found')
  const business = toBusiness(row)
  const db = await clientFor(via)
  const ctx: BusinessContext = { user, business, role, via, db, can: (p) => hasPermission(role, p), allows: allowsFor(role, business, db) }
  if (typeof gate === 'string') {
    if (!ctx.can(gate)) throw new ActionError('forbidden')
  } else if ('feature' in gate) {
    // The permission first (`forbidden`), then the entitlement and what the business offers (`not_available`)
    const permission = gate.permission ?? FEATURES[gate.feature].permission
    if (permission && !ctx.can(permission)) throw new ActionError('forbidden')
    if (!(await ctx.allows(gate.feature, gate.permission))) throw new ActionError('not_available')
  } else if (!ctx.can(gate.permission)) {
    throw new ActionError('forbidden')
  }
  // After who they are, so a stranger learns nothing about the lock
  if (lockRefuses(gate, { locked: isLocked(business.billing), via })) throw new ActionError('locked')
  if (via === 'operator') await recordActivity(businessId, actorOf(ctx), 'operator.access', typeof gate === 'string' ? { permission: gate } : 'feature' in gate ? { feature: gate.feature } : { permission: gate.permission })
  return ctx
}
