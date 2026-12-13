import { describe, expect, it } from 'vitest'
import { assignableRoles, inviteExpiry, inviteState, teamChangeProblem, type TeamActor } from './rules'

const owner: TeamActor = { userId: 'o1', role: 'owner', via: 'member' }
const admin: TeamActor = { userId: 'a1', role: 'admin', via: 'member' }
const member: TeamActor = { userId: 'm1', role: 'member', via: 'member' }
const operator: TeamActor = { userId: 'op', role: 'admin', via: 'operator' }

describe('assignableRoles', () => {
  it('lets owners and operators grant every role', () => {
    expect(assignableRoles(owner)).toEqual(['owner', 'admin', 'member', 'support'])
    expect(assignableRoles(operator)).toEqual(['owner', 'admin', 'member', 'support'])
  })
  it('keeps owner out of reach of admins', () => {
    expect(assignableRoles(admin)).toEqual(['admin', 'member', 'support'])
  })
  it('gives members and support nothing to grant', () => {
    expect(assignableRoles(member)).toEqual([])
    expect(assignableRoles({ role: 'support', via: 'member' })).toEqual([])
  })
})

describe('teamChangeProblem', () => {
  const staff = { userId: 's1', role: 'member' as const }
  const otherOwner = { userId: 'o2', role: 'owner' as const }

  it('allows an owner to promote and remove staff', () => {
    expect(teamChangeProblem(owner, staff, { kind: 'role', role: 'admin' }, 1)).toBeNull()
    expect(teamChangeProblem(owner, staff, { kind: 'remove' }, 1)).toBeNull()
  })
  it('refuses changes to yourself', () => {
    expect(teamChangeProblem(owner, { userId: 'o1', role: 'owner' }, { kind: 'role', role: 'admin' }, 2)).toBe('self')
  })
  it('stops admins from touching owners or granting owner', () => {
    expect(teamChangeProblem(admin, otherOwner, { kind: 'remove' }, 2)).toBe('owner_protected')
    expect(teamChangeProblem(admin, staff, { kind: 'role', role: 'owner' }, 1)).toBe('not_allowed')
  })
  it('stops members from managing the team at all', () => {
    expect(teamChangeProblem(member, staff, { kind: 'remove' }, 1)).toBe('not_allowed')
  })
  it('always keeps one owner', () => {
    expect(teamChangeProblem(operator, otherOwner, { kind: 'remove' }, 1)).toBe('last_owner')
    expect(teamChangeProblem(operator, otherOwner, { kind: 'role', role: 'admin' }, 1)).toBe('last_owner')
    expect(teamChangeProblem(owner, otherOwner, { kind: 'remove' }, 2)).toBeNull()
  })
  it('flags no-op role changes', () => {
    expect(teamChangeProblem(owner, staff, { kind: 'role', role: 'member' }, 1)).toBe('unchanged')
  })
})

describe('inviteState', () => {
  const now = new Date('2026-12-12T12:00:00Z')
  const base = { acceptedAt: null, revokedAt: null, expiresAt: '2026-12-19T12:00:00Z' }
  it('reads pending, accepted, revoked and expired', () => {
    expect(inviteState(base, now)).toBe('pending')
    expect(inviteState({ ...base, acceptedAt: '2026-12-13T00:00:00Z' }, now)).toBe('accepted')
    expect(inviteState({ ...base, revokedAt: '2026-12-13T00:00:00Z' }, now)).toBe('revoked')
    expect(inviteState({ ...base, expiresAt: '2026-12-12T12:00:00Z' }, now)).toBe('expired')
  })
  it('accepted wins over a later expiry', () => {
    expect(inviteState({ ...base, acceptedAt: '2026-12-13T00:00:00Z', expiresAt: '2026-12-01T00:00:00Z' }, now)).toBe('accepted')
  })
  it('expires invites after seven days', () => {
    expect(inviteExpiry(now).toISOString()).toBe('2026-12-19T12:00:00.000Z')
  })
})
