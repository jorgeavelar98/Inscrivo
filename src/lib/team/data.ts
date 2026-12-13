import 'server-only'
import type { Db } from '@/lib/supabase/types'
import { createAdminClient } from '@/lib/supabase/admin'
import { parseBrand } from '@/lib/branding/schema'
import { mediaUrl } from '@/lib/media'
import { isRole, type Role } from '@/lib/rbac'
import { hashToken, isWellFormedToken } from '@/lib/tokens'
import { inviteState, type InviteState } from './rules'

export interface TeamMember {
  userId: string
  email: string
  name: string | null
  role: Role
  joinedAt: string
}

export interface TeamInvite {
  id: string
  email: string
  role: Role
  state: InviteState
  expiresAt: string
  createdAt: string
}

export interface Team {
  members: TeamMember[]
  /** Not yet accepted or revoked (expired ones included, so they can be renewed) */
  invites: TeamInvite[]
}

/** Active members (with emails, via public.business_team) and open invites, read with `ctx.db`. */
export async function getTeam(db: Db, businessId: string): Promise<Team> {
  const [members, invites] = await Promise.all([
    db.rpc('business_team', { p_business_id: businessId }),
    db
      .from('member_invites')
      .select('id, email, role, expires_at, created_at, accepted_at, revoked_at')
      .eq('business_id', businessId)
      .is('accepted_at', null)
      .is('revoked_at', null)
      .order('created_at', { ascending: false }),
  ])
  if (members.error) throw new Error(`team: ${members.error.message}`)
  if (invites.error) throw new Error(`invites: ${invites.error.message}`)
  return {
    members: (members.data ?? []).flatMap((r) =>
      isRole(r.role) ? [{ userId: r.user_id, email: r.email, name: r.name, role: r.role, joinedAt: r.joined_at }] : [],
    ),
    invites: (invites.data ?? []).flatMap((r) =>
      isRole(r.role)
        ? [{
            id: r.id,
            email: r.email,
            role: r.role,
            state: inviteState({ acceptedAt: r.accepted_at, revokedAt: r.revoked_at, expiresAt: r.expires_at }),
            expiresAt: r.expires_at,
            createdAt: r.created_at,
          }]
        : [],
    ),
  }
}

export interface InvitePreview {
  state: InviteState
  email: string
  role: Role
  business: { name: string; slug: string; logoUrl: string | null; color: string }
}

/**
 * What the invite page shows before anyone signs in. Read with the service role: holding the
 * link is the credential (it's a 256-bit token, and only its hash is stored).
 */
export async function getInvitePreview(token: string): Promise<InvitePreview | null> {
  if (!isWellFormedToken(token)) return null
  const { data } = await createAdminClient()
    .from('member_invites')
    .select('email, role, expires_at, accepted_at, revoked_at, businesses(name, slug, vertical, brand)')
    .eq('token_hash', hashToken(token))
    .maybeSingle()
  const b = data?.businesses as { name: string; slug: string; vertical: string; brand: unknown } | null | undefined
  if (!data || !b || !isRole(data.role)) return null
  const brand = parseBrand(b.brand, b.vertical)
  return {
    state: inviteState({ acceptedAt: data.accepted_at, revokedAt: data.revoked_at, expiresAt: data.expires_at }),
    email: data.email,
    role: data.role,
    business: { name: b.name, slug: b.slug, logoUrl: mediaUrl(brand.logo), color: brand.palette.primary },
  }
}
