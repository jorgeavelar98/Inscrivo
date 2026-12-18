import { afterAll, describe, expect, it } from 'vitest'
import { createHash, randomBytes } from 'node:crypto'
import { SEED, adminClient, anonClient, userClient, userIdsByEmail } from './local'

/**
 * Team access against the local stack (seed business "test-nails", owner@example.com):
 * public.business_team, public.accept_member_invite, the one-live-invite rule and the
 * business_activity log's RLS. See migration 20261212001000_team_access.sql.
 */
const run = Date.now()
const hash = () => createHash('sha256').update(randomBytes(32)).digest('hex')

describe('team access', () => {
  const admin = adminClient()
  const createdEmails: string[] = []

  async function invite(email: string, role: string, extra: Record<string, unknown> = {}) {
    const token_hash = hash()
    const { error } = await admin.from('member_invites').insert({ business_id: SEED.businessId, email, role, token_hash, ...extra })
    if (error) throw error
    return token_hash
  }

  async function invitee(label: string) {
    const email = `${label}-${run}@example.com`
    createdEmails.push(email)
    return { email, ...(await userClient(email)) }
  }

  afterAll(async () => {
    const ids = await userIdsByEmail()
    for (const u of createdEmails.flatMap((email) => (ids.has(email) ? [{ id: ids.get(email)! }] : []))) {
      await admin.from('business_members').delete().eq('user_id', u.id)
      await admin.auth.admin.deleteUser(u.id)
    }
    await admin.from('member_invites').delete().eq('business_id', SEED.businessId).like('email', `%-${run}@example.com`)
    await admin.from('business_activity').delete().eq('business_id', SEED.businessId).eq('action', `test.${run}`)
  })

  it('lists the team with emails to members only', async () => {
    const { client } = await userClient(SEED.ownerEmail)
    const { data, error } = await client.rpc('business_team', { p_business_id: SEED.businessId })
    expect(error).toBeNull()
    expect(data?.some((r) => r.email === SEED.ownerEmail && r.role === 'owner')).toBe(true)

    const outsider = await invitee('outsider')
    const { data: hidden } = await outsider.client.rpc('business_team', { p_business_id: SEED.businessId })
    expect(hidden).toEqual([])

    const { error: anonError } = await anonClient().rpc('business_team', { p_business_id: SEED.businessId })
    expect(anonError).not.toBeNull()
  })

  it('accepts an invite once, for the invited email only', async () => {
    const { email, userId } = await invitee('staff')
    const other = await invitee('stranger')
    const tokenHash = await invite(email, 'member')

    const wrong = await admin.rpc('accept_member_invite', { p_token_hash: tokenHash, p_user_id: other.userId })
    expect(wrong.data?.[0]?.outcome).toBe('wrong_email')

    const ok = await admin.rpc('accept_member_invite', { p_token_hash: tokenHash, p_user_id: userId })
    expect(ok.error).toBeNull()
    expect(ok.data?.[0]).toMatchObject({ business_id: SEED.businessId, role: 'member', outcome: 'ok' })
    const { data: member } = await admin.from('business_members').select('role, status').eq('business_id', SEED.businessId).eq('user_id', userId).single()
    expect(member).toEqual({ role: 'member', status: 'active' })

    // Clicking again is harmless; anyone else is told it's used
    expect((await admin.rpc('accept_member_invite', { p_token_hash: tokenHash, p_user_id: userId })).data?.[0]?.outcome).toBe('ok')
    expect((await admin.rpc('accept_member_invite', { p_token_hash: tokenHash, p_user_id: other.userId })).data?.[0]?.outcome).toBe('used')
  })

  it('refuses unknown, expired and revoked invites', async () => {
    const { email, userId } = await invitee('late')
    expect((await admin.rpc('accept_member_invite', { p_token_hash: hash(), p_user_id: userId })).data?.[0]?.outcome).toBe('invalid')

    const expired = await invite(email, 'member', { expires_at: new Date(Date.now() - 86_400_000).toISOString() } /* a day back: the database clock may lag */)
    expect((await admin.rpc('accept_member_invite', { p_token_hash: expired, p_user_id: userId })).data?.[0]?.outcome).toBe('expired')
    await admin.from('member_invites').update({ revoked_at: new Date().toISOString() }).eq('token_hash', expired)

    const revoked = await invite(email, 'member', { revoked_at: new Date().toISOString() })
    expect((await admin.rpc('accept_member_invite', { p_token_hash: revoked, p_user_id: userId })).data?.[0]?.outcome).toBe('revoked')
  })

  it('can make someone an owner, and never lowers an existing role', async () => {
    const { email, userId } = await invitee('coowner')
    const ownerInvite = await invite(email, 'owner')
    expect((await admin.rpc('accept_member_invite', { p_token_hash: ownerInvite, p_user_id: userId })).data?.[0]?.role).toBe('owner')

    const lower = await invite(email, 'support')
    const result = await admin.rpc('accept_member_invite', { p_token_hash: lower, p_user_id: userId })
    expect(result.data?.[0]).toMatchObject({ role: 'owner', outcome: 'ok' })
  })

  it('keeps one live invite per person', async () => {
    const email = `dupe-${run}@example.com`
    await invite(email, 'member')
    await expect(invite(email, 'admin')).rejects.toMatchObject({ code: '23505' })
  })

  it('only lets members call accept through server code', async () => {
    const { client, userId } = await invitee('selfserve')
    const { error } = await client.rpc('accept_member_invite', { p_token_hash: hash(), p_user_id: userId })
    expect(error).not.toBeNull()
  })

  it('shows the activity log to owners only, and lets no one write it directly', async () => {
    const { error } = await admin.from('business_activity').insert({ business_id: SEED.businessId, action: `test.${run}`, via: 'operator' })
    expect(error).toBeNull()

    const { client: owner } = await userClient(SEED.ownerEmail)
    const { data: seen } = await owner.from('business_activity').select('action').eq('action', `test.${run}`)
    expect(seen).toHaveLength(1)

    const outsider = await invitee('snoop')
    const { data: hidden } = await outsider.client.from('business_activity').select('action').eq('action', `test.${run}`)
    expect(hidden).toEqual([])

    const { error: writeError } = await owner.from('business_activity').insert({ business_id: SEED.businessId, action: `test.${run}` })
    expect(writeError).not.toBeNull()
  })

  it('never leaves a business without an owner, even when two owners change each other at once', async () => {
    const { data: biz, error } = await admin.from('businesses').insert({ slug: `guard-${run}`, name: 'Guard test' }).select('id').single()
    if (error) throw error
    try {
      const a = await invitee('owner-a')
      const b = await invitee('owner-b')
      await admin.from('business_members').insert([
        { business_id: biz.id, user_id: a.userId, role: 'owner' },
        { business_id: biz.id, user_id: b.userId, role: 'owner' },
      ])
      // A removes B while B demotes A: only one may win
      const results = await Promise.all([
        admin.rpc('update_team_member', { p_business_id: biz.id, p_user_id: b.userId, p_role: null as unknown as string }),
        admin.rpc('update_team_member', { p_business_id: biz.id, p_user_id: a.userId, p_role: 'admin' }),
      ])
      expect(results.map((r) => r.data).sort()).toEqual(['last_owner', 'ok'])
      const { data: owners } = await admin.from('business_members').select('user_id').eq('business_id', biz.id).eq('status', 'active').eq('role', 'owner')
      expect(owners).toHaveLength(1)
    } finally {
      await admin.from('businesses').delete().eq('id', biz.id)
    }
  })
})
