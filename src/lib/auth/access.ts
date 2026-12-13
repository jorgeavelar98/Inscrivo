import 'server-only'
import { cache } from 'react'
import { notFound, redirect } from 'next/navigation'
import type { User } from '@supabase/supabase-js'
import { createAdminClient } from '@/lib/supabase/admin'
import { BUSINESS_COLUMNS, toBusiness, type Business } from '@/lib/businesses/model'
import { hasPermission, isRole, type Permission, type Role } from '@/lib/rbac'
import { ActionError } from '@/lib/actions'
import { getUser, requireUser } from './session'

export interface Membership {
  businessId: string
  role: Role
  slug: string
  name: string
  vertical: string
}

/** Every business the user belongs to, oldest first. */
export const getMemberships = cache(async (userId: string): Promise<Membership[]> => {
  const { data, error } = await createAdminClient()
    .from('business_members')
    .select('role, business_id, businesses(slug, name, vertical, created_at)')
    .eq('user_id', userId)
    .eq('status', 'active')
  if (error) throw new Error(`memberships: ${error.message}`)
  return (data ?? [])
    .flatMap((m) => {
      const b = m.businesses as { slug: string; name: string; vertical: string; created_at: string } | null
      return b && isRole(m.role) ? [{ m: { businessId: m.business_id, role: m.role, slug: b.slug, name: b.name, vertical: b.vertical }, createdAt: b.created_at }] : []
    })
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .map((x) => x.m)
})

export interface BusinessContext {
  user: User
  business: Business
  role: Role
  can: (permission: Permission) => boolean
}

/**
 * For dashboard pages under /[biz]: the signed-in member's view of that business. Redirects to
 * sign-in, follows renamed slugs, and 404s for non-members.
 */
export const getBusinessContext = cache(async (slug: string, path = ''): Promise<BusinessContext> => {
  const user = await requireUser(`/${slug}${path}`)
  const supabase = createAdminClient()
  const { data: row } = await supabase.from('businesses').select(BUSINESS_COLUMNS).eq('slug', slug).maybeSingle()
  if (!row) {
    const { data: old } = await supabase.from('business_slug_history').select('businesses(slug)').eq('old_slug', slug).maybeSingle()
    const current = (old?.businesses as { slug: string } | null)?.slug
    if (current) redirect(`/${current}${path}`)
    notFound()
  }
  const membership = (await getMemberships(user.id)).find((m) => m.businessId === row.id)
  if (!membership) notFound()
  const role = membership.role
  return { user, business: toBusiness(row), role, can: (p) => hasPermission(role, p) }
})

/**
 * For server actions: the caller must be an active member of `businessId` with `permission`.
 * Throws ActionError so runAction() turns it into a result.
 */
export async function requireBusinessAccess(businessId: string, permission?: Permission): Promise<BusinessContext> {
  const user = await getUser()
  if (!user) throw new ActionError('unauthenticated')
  const membership = (await getMemberships(user.id)).find((m) => m.businessId === businessId)
  if (!membership) throw new ActionError('forbidden')
  if (permission && !hasPermission(membership.role, permission)) throw new ActionError('forbidden')
  const { data: row } = await createAdminClient().from('businesses').select(BUSINESS_COLUMNS).eq('id', businessId).single()
  if (!row) throw new ActionError('not_found')
  return { user, business: toBusiness(row), role: membership.role, can: (p) => hasPermission(membership.role, p) }
}
