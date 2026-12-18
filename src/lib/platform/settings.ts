import 'server-only'
import { revalidateTag } from 'next/cache'
import { z } from 'zod'
import { cachedRead, tags } from '@/lib/cache'
import { createAdminClient } from '@/lib/supabase/admin'
import { LOCKOUT_DAYS_MAX } from '@/lib/billing/lapse'

/**
 * The platform's operator switches (public.platform_settings, one row): defaults a business may
 * override in business_billing. Read through `getPlatformSettings` (cached, expired by
 * `updatePlatformSettings`), changed only through `updatePlatformSettings` (validated, logged to
 * public.platform_activity). Phase 9's control center grows this row and these two functions; env
 * vars stay for secrets and infrastructure.
 */
export interface PlatformSettings {
  /** Days of warning between a payment going overdue and the lock */
  lockoutDays: number
  /** Whether a locked business's public site answers like a suspended one */
  lockTakesSiteDown: boolean
  /** Stripe Tax on subscription checkouts */
  stripeTax: boolean
  /** The Stripe mode whose subscriptions change businesses (the database applies it too) */
  billingLivemode: boolean
}

export const platformSettingsPatch = z
  .object({
    lockoutDays: z.number().int().min(0).max(LOCKOUT_DAYS_MAX),
    lockTakesSiteDown: z.boolean(),
    stripeTax: z.boolean(),
    billingLivemode: z.boolean(),
  })
  .partial()
  .strict()
export type PlatformSettingsPatch = z.infer<typeof platformSettingsPatch>

const COLUMNS = 'lockout_days, lock_takes_site_down, stripe_tax, billing_livemode'

async function readPlatformSettings(): Promise<PlatformSettings> {
  const { data, error } = await createAdminClient().from('platform_settings').select(COLUMNS).single()
  if (error) throw new Error(`platform settings: ${error.message}`)
  return { lockoutDays: data.lockout_days, lockTakesSiteDown: data.lock_takes_site_down, stripeTax: data.stripe_tax, billingLivemode: data.billing_livemode }
}

/** The settings, at most five minutes old; `updatePlatformSettings` refreshes them at once. */
export const getPlatformSettings = cachedRead(readPlatformSettings, ['platform-settings'], { tags: [tags.platform], revalidate: 300 })

export function expirePlatform(): void {
  revalidateTag(tags.platform, { expire: 0 })
}

/** The settings as they are now, past the cache: for money and lock decisions. */
export const getPlatformSettingsNow = readPlatformSettings

/**
 * Changes the switches in `patch` and logs who changed what (before and after, only what
 * changed). Returns the settings now. Callers are operator routes (readOperatorJson).
 */
export async function updatePlatformSettings(input: unknown, actorEmail: string | null): Promise<PlatformSettings> {
  const patch = platformSettingsPatch.parse(input)
  const before = await readPlatformSettings()
  const next = { ...before, ...patch }
  const changed = (Object.keys(patch) as (keyof PlatformSettings)[]).filter((k) => before[k] !== next[k])
  if (!changed.length) return before
  const db = createAdminClient()
  const { error } = await db
    .from('platform_settings')
    .update({
      lockout_days: next.lockoutDays,
      lock_takes_site_down: next.lockTakesSiteDown,
      stripe_tax: next.stripeTax,
      billing_livemode: next.billingLivemode,
      updated_by: actorEmail,
    })
    .eq('id', true)
  if (error) throw new Error(`update platform settings: ${error.message}`)
  const details = Object.fromEntries(changed.map((k) => [k, { from: before[k], to: next[k] }]))
  const { error: logError } = await db.from('platform_activity').insert({ actor_email: actorEmail, action: 'platform.settings', details })
  if (logError) console.error('[platform] activity', logError.message)
  expirePlatform()
  return next
}
