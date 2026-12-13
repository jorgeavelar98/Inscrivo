/**
 * Who may invite whom, and which membership changes are allowed. Pure, so the dashboard can hide
 * what the server would refuse, and both share one rule set.
 *
 * - Owners and operators (support access) can grant any role, including owner.
 * - Admins can grant admin, member and support, and can't touch owners.
 * - Nobody changes or removes their own membership here (no accidental lockouts).
 * - A business always keeps at least one owner.
 */
import { ROLES, hasPermission, type Role } from '@/lib/rbac'

/** How the signed-in person reached a business: as one of its members, or as a platform operator. */
export type AccessVia = 'member' | 'operator'

export interface TeamActor {
  userId: string
  role: Role
  via: AccessVia
}

export interface TeamMemberRef {
  userId: string
  role: Role
}

export const INVITE_TTL_DAYS = 7

/** Higher is more access. */
export const ROLE_RANK: Record<Role, number> = { support: 1, member: 2, admin: 3, owner: 4 }

/** The roles `actor` may give through an invite or a role change. */
export function assignableRoles(actor: Pick<TeamActor, 'role' | 'via'>): Role[] {
  if (actor.via === 'operator' || actor.role === 'owner') return [...ROLES]
  if (hasPermission(actor.role, 'team:manage')) return ROLES.filter((r) => r !== 'owner')
  return []
}

export type TeamChange = { kind: 'role'; role: Role } | { kind: 'remove' }

export type TeamChangeProblem = 'not_allowed' | 'self' | 'owner_protected' | 'last_owner' | 'unchanged'

/** Why `actor` can't make `change` to `target`, or null when it's allowed. */
export function teamChangeProblem(actor: TeamActor, target: TeamMemberRef, change: TeamChange, ownerCount: number): TeamChangeProblem | null {
  const assignable = assignableRoles(actor)
  if (!assignable.length) return 'not_allowed'
  if (target.userId === actor.userId) return 'self'
  if (target.role === 'owner' && !assignable.includes('owner')) return 'owner_protected'
  if (change.kind === 'role') {
    if (change.role === target.role) return 'unchanged'
    if (!assignable.includes(change.role)) return 'not_allowed'
  }
  const losesOwner = target.role === 'owner' && (change.kind === 'remove' || change.role !== 'owner')
  if (losesOwner && ownerCount <= 1) return 'last_owner'
  return null
}

export type InviteState = 'pending' | 'accepted' | 'revoked' | 'expired'

export function inviteState(invite: { acceptedAt: string | null; revokedAt: string | null; expiresAt: string }, now = new Date()): InviteState {
  if (invite.acceptedAt) return 'accepted'
  if (invite.revokedAt) return 'revoked'
  return new Date(invite.expiresAt).getTime() <= now.getTime() ? 'expired' : 'pending'
}

export function inviteExpiry(now = new Date()): Date {
  return new Date(now.getTime() + INVITE_TTL_DAYS * 24 * 60 * 60 * 1000)
}

/** Outcomes of public.accept_member_invite (see migration 20261212001000_team_access.sql). */
export const ACCEPT_OUTCOMES = ['ok', 'invalid', 'revoked', 'expired', 'used', 'wrong_email'] as const
export type AcceptOutcome = (typeof ACCEPT_OUTCOMES)[number]

export function isAcceptOutcome(value: unknown): value is AcceptOutcome {
  return typeof value === 'string' && (ACCEPT_OUTCOMES as readonly string[]).includes(value)
}
