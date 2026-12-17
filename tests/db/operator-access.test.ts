import { afterEach, describe, expect, it, vi } from 'vitest'
import { SEED, adminClient, userClient } from './local'

/**
 * The real `requireBusinessAccess` (src/lib/auth/access.ts) against the local stack, with only the
 * sign-in stubbed: who the caller is, and whether they are a platform operator. What it promises
 * for every action: the gate is checked in order (permission → `forbidden`, then the rest of a
 * feature → `not_available`), and every operator call is written to the business's activity log,
 * whichever kind of gate it passed. A feature-gated action used to skip the log, because the
 * permission was only checked after access had been resolved.
 */
const mocks = vi.hoisted(() => ({ user: null as { id: string; email: string } | null, operator: false }))
vi.mock('@/lib/auth/session', () => ({ getUser: async () => mocks.user, requireUser: async () => mocks.user }))
vi.mock('@/lib/operator-auth', () => ({ isOperator: async () => mocks.operator }))
vi.mock('@/lib/supabase/admin', async () => {
  const { adminClient: local } = await import('./local')
  return { createAdminClient: () => local() }
})
vi.mock('@/lib/supabase/server', async () => {
  const { adminClient: local } = await import('./local')
  return { createClient: async () => local() }
})

const { requireBusinessAccess } = await import('@/lib/auth/access')
const admin = adminClient()
const stamp = Date.now()
const operatorEmail = `operator-access-${stamp}@example.com`
let operatorId = ''
let restore: (() => Promise<unknown>) | null = null

afterEach(async () => {
  mocks.user = null
  mocks.operator = false
  await restore?.()
  restore = null
  await admin.from('business_activity').delete().eq('actor_email', operatorEmail)
})

async function asOperator() {
  operatorId ||= (await userClient(operatorEmail)).userId
  mocks.user = { id: operatorId, email: operatorEmail }
  mocks.operator = true
}

const logged = async () => (await admin.from('business_activity').select('action, via, details').eq('business_id', SEED.businessId).eq('actor_email', operatorEmail)).data ?? []

describe('requireBusinessAccess', () => {
  it('logs an operator call gated by a permission', async () => {
    await asOperator()
    await requireBusinessAccess(SEED.businessId, 'catalog:write')
    expect(await logged()).toEqual([{ action: 'operator.access', via: 'operator', details: { permission: 'catalog:write' } }])
  })

  it('logs an operator call gated by a feature too', async () => {
    await asOperator()
    await requireBusinessAccess(SEED.businessId, { feature: 'staff' })
    expect(await logged()).toEqual([{ action: 'operator.access', via: 'operator', details: { feature: 'staff' } }])
  })

  it('refuses a feature the business’s plan doesn’t include with not_available, and logs nothing', async () => {
    await asOperator()
    const { data: before } = await admin.from('businesses').select('entitlements').eq('id', SEED.businessId).single()
    restore = async () => admin.from('businesses').update({ entitlements: before!.entitlements }).eq('id', SEED.businessId)
    await admin.from('businesses').update({ entitlements: { ...(before!.entitlements as object), customDomain: false } }).eq('id', SEED.businessId)
    await expect(requireBusinessAccess(SEED.businessId, { feature: 'customDomain' })).rejects.toMatchObject({ code: 'not_available' })
    expect(await logged()).toEqual([])
  })

  it('answers a signed-in stranger with forbidden, and a member without the feature’s permission the same way', async () => {
    const { userId } = await userClient(`operator-access-stranger-${stamp}@example.com`)
    mocks.user = { id: userId, email: `operator-access-stranger-${stamp}@example.com` }
    await expect(requireBusinessAccess(SEED.businessId, { feature: 'staff' })).rejects.toMatchObject({ code: 'forbidden' })
    await expect(requireBusinessAccess(SEED.businessId, 'catalog:write')).rejects.toMatchObject({ code: 'forbidden' })
    expect(await logged()).toEqual([])
  })
})
