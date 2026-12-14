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
  return { user, business: toBusiness(row), role, via, db: await clientFor(via), can: (p) => hasPermission(role, p) }
})

/**
 * For server actions: the caller must be an active member of `businessId` with `permission`, or a
 * platform operator. Operator actions are written to the business's activity log. Throws
 * ActionError so runAction() turns it into a result.
 */
export async function requireBusinessAccess(businessId: string, permission?: Permission): Promise<BusinessContext> {
  // In parallel: the business row is only used once access is confirmed below
  const [user, { data: row }] = await Promise.all([
    getUser(),
    createAdminClient().from('businesses').select(BUSINESS_COLUMNS).eq('id', businessId).maybeSingle(),
  ])
  if (!user) throw new ActionError('unauthenticated')
  const access = await resolveAccess(user.id, businessId)
  if (!access) throw new ActionError('forbidden')
  const { role, via } = access
  if (permission && !hasPermission(role, permission)) throw new ActionError('forbidden')
  if (!row) throw new ActionError('not_found')
  const ctx: BusinessContext = { user, business: toBusiness(row), role, via, db: await clientFor(via), can: (p) => hasPermission(role, p) }
  if (via === 'operator' && permission) await recordActivity(businessId, actorOf(ctx), 'operator.access', { permission })
  return ctx
}
