import 'server-only'
import { z } from 'zod'
import { expireBusiness } from '@/lib/cache'
import type { Json } from '@/lib/db/types'
import { getEntitlements, PLAN_ENTITLEMENTS, planOf, type Entitlements, type Plan } from '@/lib/entitlements'
import { followUp } from '@/lib/follow-up'
import { ACTIVE_STATUSES } from '@/lib/booking/status'
import { closeUnpayableSessions } from '@/lib/payments/checkout'
import { stripeMode } from '@/lib/payments/stripe'
import { syncLocks } from '@/lib/billing/tick'
import { LOCKOUT_DAYS_MAX } from '@/lib/billing/lapse'
import { loadOperatorHistory } from '@/lib/platform/activity'
import type { HistoryEntry } from '@/lib/platform/history'
import { createAdminClient } from '@/lib/supabase/admin'
import { maybeOne } from '@/lib/supabase/read'
import { loadBusiness } from './load'
import { BPS_MAX, ENTITLEMENT_FLAGS, STAFF_LIMIT_MAX, type EntitlementFlag } from './overrides'

/**
 * An operator's switches for one business (/ops/clients/<slug>): its plan's features turned on or
 * off one by one (businesses.entitlements; null goes back to the plan), suspended or active, and
 * the billing numbers (lockout days, card deposit fee, whether a lock takes the site down).
 * Validated here, then changed and logged (who, each change from and to) in one transaction by
 * public.operator_update_business. The log is the operator's own: the business's members can't
 * read it. Then what the change calls for runs as follow-ups: the business's caches, the card
 * pages it can no longer take, the lock.
 */
const flag = z.boolean().nullable()
export const businessOverridesPatch = z
  .object({
    entitlements: z
      .object({
        ...(Object.fromEntries(ENTITLEMENT_FLAGS.map((k) => [k, flag])) as Record<EntitlementFlag, typeof flag>),
        staffCount: z.number().int().min(1).max(STAFF_LIMIT_MAX).nullable(),
      })
      .partial()
      .strict(),
    status: z.enum(['active', 'suspended']),
    lockoutDays: z.number().int().min(0).max(LOCKOUT_DAYS_MAX).nullable(),
    depositFeeBps: z.number().int().min(0).max(BPS_MAX),
    lockTakesSiteDown: z.boolean().nullable(),
  })
  .partial()
  .strict()
export type BusinessOverridesPatch = z.infer<typeof businessOverridesPatch>

const BILLING_COLUMN = { lockoutDays: 'lockout_days', depositFeeBps: 'deposit_fee_bps', lockTakesSiteDown: 'lock_takes_site_down' } as const

export type OperatorResult = { ok: true; changes: Record<string, { from: Json; to: Json }> } | { ok: false; error: string; status: number }

/** Changes a business's switches as the operator `actorEmail`. */
export async function updateBusinessOverrides(slug: string, input: unknown, actorEmail: string): Promise<OperatorResult> {
  const parsed = businessOverridesPatch.safeParse(input)
  if (!parsed.success) return { ok: false, error: parsed.error.issues.map((i) => `${i.path.join('.') || 'input'}: ${i.message}`).join('; '), status: 400 }
  const patch = parsed.data
  const db = createAdminClient()
  const row = await maybeOne(db.from('businesses').select('id').eq('slug', slug).maybeSingle(), 'business of settings change')
  if (!row) return { ok: false, error: 'client not found', status: 404 }

  const columns: Record<string, Json> = {}
  if (patch.entitlements) columns.entitlements = patch.entitlements
  if (patch.status) columns.status = patch.status
  for (const [key, column] of Object.entries(BILLING_COLUMN) as [keyof typeof BILLING_COLUMN, string][]) {
    if (patch[key] !== undefined) columns[column] = patch[key]
  }
  if (!Object.keys(columns).length) return { ok: true, changes: {} }

  const { data, error } = await db.rpc('operator_update_business', { p_business: row.id, p_patch: columns, p_actor: actorEmail })
  if (error) {
    // The database refuses what zod let through only for a rule of its own (a check constraint)
    if (error.code === '22023' || error.code === '23514') return { ok: false, error: error.message, status: 400 }
    throw new Error(`update business settings: ${error.message}`)
  }
  const changes = (data ?? {}) as Record<string, { from: Json; to: Json }>
  const changed = Object.keys(changes)
  if (!changed.length) return { ok: true, changes }

  expireBusiness(row.id)
  // A feature or the status that went away can leave card pages open that the business can no
  // longer take; the card rule decides which, and they are closed (the tick finishes if this fails)
  if (changed.some((k) => k.startsWith('entitlements.') || k === 'status')) {
    const business = await loadBusiness(row.id)
    if (business) await closeUnpayableSessions(business)
  }
  // More days can lift a lock, fewer can start one: now, not at the next tick
  if (changed.includes('lockout_days')) await followUp('lock after lockout days', async () => void (await syncLocks(new Date(), row.id)), undefined)
  return { ok: true, changes }
}

export interface BusinessSettingsPanel {
  id: string
  slug: string
  name: string
  plan: Plan
  status: 'draft' | 'active' | 'suspended'
  /** The plan's own features, before any override */
  planDefaults: Entitlements
  /** The operator's overrides as stored (a key missing is "plan default") */
  overrides: Partial<Entitlements>
  /** What the business gets now: the plan plus the overrides (before any lock) */
  effective: Entitlements
  locked: boolean
  /** What turning booking or deposits off, or suspending, would leave stranded */
  activeBookings: number
  openCardSessions: number
  history: HistoryEntry[]
}

/** The settings tab's data, or null when there is no such business. */
export async function loadBusinessSettingsPanel(slug: string): Promise<BusinessSettingsPanel | null> {
  const db = createAdminClient()
  const row = await maybeOne(
    db.from('businesses').select('id, slug, name, plan, entitlements, status, business_billing(locked_at)').eq('slug', slug).maybeSingle(),
    'business settings panel',
  )
  if (!row) return null
  const livemode = stripeMode()
  const [bookings, sessions, history] = await Promise.all([
    db.from('bookings').select('id', { count: 'exact', head: true }).eq('business_id', row.id).in('status', ACTIVE_STATUSES),
    // This deployment's mode only (Preview and production share the database); none without Stripe
    livemode === null
      ? Promise.resolve({ count: 0, error: null })
      : db.from('payments').select('id', { count: 'exact', head: true }).eq('business_id', row.id).eq('method', 'card').eq('kind', 'deposit').eq('status', 'pending').eq('livemode', livemode),
    loadOperatorHistory({ businessId: row.id }),
  ])
  if (bookings.error) throw new Error(`count bookings: ${bookings.error.message}`)
  if (sessions.error) throw new Error(`count card sessions: ${sessions.error.message}`)
  const plan = planOf(row.plan)
  const billing = Array.isArray(row.business_billing) ? row.business_billing[0] : row.business_billing
  const stored = row.entitlements && typeof row.entitlements === 'object' && !Array.isArray(row.entitlements) ? (row.entitlements as Record<string, unknown>) : {}
  const defaults = PLAN_ENTITLEMENTS[plan]
  const overrides = Object.fromEntries(Object.entries(stored).filter(([k]) => k in defaults)) as Partial<Entitlements>
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    plan,
    status: row.status as BusinessSettingsPanel['status'],
    planDefaults: defaults,
    overrides,
    effective: getEntitlements(row.plan, row.entitlements),
    locked: Boolean(billing?.locked_at),
    activeBookings: bookings.count ?? 0,
    openCardSessions: sessions.count ?? 0,
    history,
  }
}
