import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { SEED, adminClient, anonClient, userClient } from './local'

/**
 * The operator log (public.platform_activity) and public.update_platform_settings, the one way a
 * platform switch changes (Phase 9): the change and its log entry are one transaction, so a
 * refused change writes neither; and nobody but the service role can read the log, change the
 * settings or call the function — not a business's owner, not even about their own business.
 */
const admin = adminClient()
const ACTOR = 'operator-log-test@example.com'
let before: { lockout_days: number; stripe_tax: boolean }

const entries = async () => (await admin.from('platform_activity').select('action, details, business_id').eq('actor_email', ACTOR).order('created_at')).data ?? []

beforeAll(async () => {
  before = (await admin.from('platform_settings').select('lockout_days, stripe_tax').single()).data!
})
afterAll(async () => {
  await admin.from('platform_settings').update(before).eq('id', true)
  await admin.from('platform_activity').delete().eq('actor_email', ACTOR)
})

describe('update_platform_settings', () => {
  it('changes the row and logs each changed column, from and to, in one call', async () => {
    const { data, error } = await admin.rpc('update_platform_settings', { p_patch: { lockout_days: before.lockout_days + 1, stripe_tax: before.stripe_tax }, p_actor: ACTOR })
    expect(error).toBeNull()
    expect(data).toMatchObject({ lockout_days: before.lockout_days + 1, updated_by: ACTOR })
    // stripe_tax didn't change, so it isn't in the entry
    expect(await entries()).toEqual([{ action: 'platform.settings', business_id: null, details: { lockout_days: { from: before.lockout_days, to: before.lockout_days + 1 } } }])
  })

  it('logs nothing when nothing changed', async () => {
    const count = (await entries()).length
    const now = (await admin.from('platform_settings').select('lockout_days').single()).data!
    expect((await admin.rpc('update_platform_settings', { p_patch: { lockout_days: now.lockout_days }, p_actor: ACTOR })).error).toBeNull()
    expect(await entries()).toHaveLength(count)
  })

  it('refuses an unknown column, a wrong type or a value out of range, and writes neither the change nor a log', async () => {
    const row = (await admin.from('platform_settings').select('lockout_days, stripe_tax').single()).data!
    const count = (await entries()).length
    for (const p_patch of [{ surprise: 1 }, { lockout_days: 'many' }, { lockout_days: 1000 }, { stripe_tax: true, lockout_days: -1 }, { updated_by: 'someone' }]) {
      const { error } = await admin.rpc('update_platform_settings', { p_patch, p_actor: ACTOR })
      expect(error, JSON.stringify(p_patch)).not.toBeNull()
    }
    expect((await admin.from('platform_settings').select('lockout_days, stripe_tax').single()).data).toEqual(row)
    expect(await entries()).toHaveLength(count)
  })
})

describe('who can reach it', () => {
  it('a business owner can neither read the settings or the log (even about their own business), nor change them, nor call the function', async () => {
    const { client } = await userClient(SEED.ownerEmail)
    // A log entry about the owner's own business
    await admin.from('platform_activity').insert({ actor_email: ACTOR, action: 'operator.billing.demo', business_id: SEED.businessId })
    for (const c of [client, anonClient()]) {
      const settings = await c.from('platform_settings').select('*')
      expect(settings.data ?? []).toEqual([])
      const log = await c.from('platform_activity').select('*').eq('business_id', SEED.businessId)
      expect(log.data ?? []).toEqual([])
      await c.from('platform_settings').update({ lockout_days: 1 }).eq('id', true)
      await c.from('platform_activity').insert({ actor_email: 'me', action: 'platform.settings' })
      const call = await c.rpc('update_platform_settings', { p_patch: { lockout_days: 1 }, p_actor: 'me' })
      expect(call.error).not.toBeNull()
    }
    expect((await admin.from('platform_settings').select('lockout_days').single()).data!.lockout_days).not.toBe(1)
    expect((await admin.from('platform_activity').select('id').eq('actor_email', 'me')).data).toEqual([])
  })

  it('the service role reads the log about one business, and the business’s own log holds no operator change', async () => {
    const { data } = await admin.from('platform_activity').select('action').eq('business_id', SEED.businessId).eq('actor_email', ACTOR)
    expect(data!.map((r) => r.action)).toContain('operator.billing.demo')
    expect((await admin.from('business_activity').select('id').like('action', 'operator.billing.%')).data).toEqual([])
  })
})
