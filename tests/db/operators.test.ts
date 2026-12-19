import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SEED, adminClient, anonClient, userClient } from './local'

/**
 * Operators added from /ops (public.operators, src/lib/platform/operators.ts, the real
 * getOperatorAccess with only the session stubbed): an added operator gets in, and is out on the
 * next request once removed; only a permanent operator (OPERATOR_EMAILS) changes the list, never
 * a permanent one; each change is logged with it; a failed read of the list lets nobody in through
 * it; and nobody but the service role can read or change the list.
 */
const ROOT = 'operators-root@example.com'
const ADDED = 'operators-added@example.com'
const confirmed = '2026-12-12T00:00:00Z'
const mocks = vi.hoisted(() => ({ user: null as { email: string; email_confirmed_at: string | null } | null, breakOperators: false }))
vi.mock('@/lib/auth/session', () => ({ getUser: async () => mocks.user }))
vi.mock('@/lib/supabase/admin', async () => {
  const { adminClient: local } = await import('./local')
  return {
    createAdminClient: () => {
      const client = local()
      if (!mocks.breakOperators) return client
      // The operators table can't be read, the way an outage would look
      return new Proxy(client, { get: (target, key) => (key === 'from' ? (table: string) => target.from((table === 'operators' ? 'operators_gone' : table) as 'operators') : Reflect.get(target, key)) })
    },
  }
})

const { getOperatorAccess } = await import('@/lib/operator-auth')
const { POST } = await import('@/app/api/operator/operators/route')
const { listOperators } = await import('@/lib/platform/operators')

const admin = adminClient()
const as = (email: string, isConfirmed = true) => {
  mocks.user = { email, email_confirmed_at: isConfirmed ? confirmed : null }
}
const post = (body: unknown) => POST(new Request('http://localhost/api/operator/operators', { method: 'POST', body: JSON.stringify(body) }) as never)
const entries = async () => (await admin.from('platform_activity').select('actor_email, action, details').in('action', ['operators.add', 'operators.remove']).eq('actor_email', ROOT).order('created_at')).data ?? []

beforeEach(() => {
  vi.stubEnv('OPERATOR_EMAILS', `${ROOT}, other-root@example.com`)
  mocks.breakOperators = false
})
afterEach(() => {
  vi.unstubAllEnvs()
  mocks.user = null
})
afterAll(async () => {
  await admin.from('operators').delete().in('email', [ADDED, 'operators-third@example.com'])
  await admin.from('platform_activity').delete().eq('actor_email', ROOT)
})

describe('adding and removing', () => {
  it('a permanent operator adds one; they get in on their next request, and are out once removed', async () => {
    as(ADDED)
    expect(await getOperatorAccess()).toEqual({ status: 'forbidden', email: ADDED })
    as(ROOT)
    expect(await getOperatorAccess()).toEqual({ status: 'operator', email: ROOT, root: true })
    expect((await post({ action: 'add', email: ' Operators-Added@Example.com ' })).status).toBe(200)
    as(ADDED)
    expect(await getOperatorAccess()).toEqual({ status: 'operator', email: ADDED, root: false })
    // Not confirmed: still no
    as(ADDED, false)
    expect((await getOperatorAccess()).status).toBe('forbidden')
    as(ROOT)
    expect((await post({ action: 'remove', email: ADDED })).status).toBe(200)
    as(ADDED)
    expect((await getOperatorAccess()).status).toBe('forbidden')
    expect(await entries()).toEqual([
      { actor_email: ROOT, action: 'operators.add', details: { email: ADDED } },
      { actor_email: ROOT, action: 'operators.remove', details: { email: ADDED } },
    ])
  })

  it('an added operator can’t change the list, and nobody can add or remove a permanent one', async () => {
    as(ROOT)
    expect((await post({ action: 'add', email: ADDED })).status).toBe(200)
    as(ADDED)
    expect((await post({ action: 'add', email: 'operators-third@example.com' })).status).toBe(403)
    expect((await post({ action: 'remove', email: ADDED })).status).toBe(403)
    as(ROOT)
    expect((await post({ action: 'remove', email: 'other-root@example.com' })).status).toBe(409)
    expect((await post({ action: 'remove', email: ROOT })).status).toBe(409)
    expect((await post({ action: 'add', email: 'other-root@example.com' })).status).toBe(409)
    expect((await post({ action: 'add', email: ADDED })).status).toBe(409)
    expect((await post({ action: 'remove', email: 'operators-third@example.com' })).status).toBe(404)
    expect((await post({ action: 'add', email: 'not an email' })).status).toBe(400)
    expect((await post({ action: 'promote', email: ADDED })).status).toBe(400)
    expect((await listOperators()).added.map((o) => o.email)).toEqual([ADDED])
    // Someone who isn't an operator at all
    as('owner@example.com')
    expect((await post({ action: 'add', email: 'operators-third@example.com' })).status).toBe(403)
    expect((await admin.from('operators').select('email').eq('email', 'operators-third@example.com')).data).toEqual([])
  })

  it('a failed read of the list lets nobody in through it, and the permanent operators still get in', async () => {
    as(ROOT)
    await post({ action: 'add', email: ADDED }).catch(() => null)
    mocks.breakOperators = true
    as(ADDED)
    expect((await getOperatorAccess()).status).toBe('forbidden')
    as(ROOT)
    expect(await getOperatorAccess()).toMatchObject({ status: 'operator', root: true })
  })
})

describe('who can reach it', () => {
  it('a business owner can neither read nor change the list, nor call its functions', async () => {
    const { client } = await userClient(SEED.ownerEmail)
    for (const c of [client, anonClient()]) {
      expect((await c.from('operators').select('*')).data ?? []).toEqual([])
      await c.from('operators').insert({ email: SEED.ownerEmail })
      expect((await c.rpc('add_operator', { p_email: SEED.ownerEmail, p_actor: 'me' })).error).not.toBeNull()
      expect((await c.rpc('remove_operator', { p_email: ADDED, p_actor: 'me' })).error).not.toBeNull()
    }
    expect((await admin.from('operators').select('email').eq('email', SEED.ownerEmail)).data).toEqual([])
  })

  it('the table refuses an address that isn’t lowercase and trimmed', async () => {
    expect((await admin.from('operators').insert({ email: ' Mixed@Example.com' })).error).not.toBeNull()
    expect((await admin.from('operators').insert({ email: 'nope' })).error).not.toBeNull()
  })
})
