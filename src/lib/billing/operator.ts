import 'server-only'
import { z } from 'zod'
import { expireBusiness } from '@/lib/cache'
import { loadBusiness } from '@/lib/businesses/load'
import { PLANS } from '@/lib/entitlements'
import { getStripe, stripeErrorSummary } from '@/lib/payments/stripe'
import { BPS_MAX } from '@/lib/businesses/overrides'
import { updateBusinessOverrides } from '@/lib/businesses/operator-settings'
import { recordOperatorActivity } from '@/lib/platform/activity'
import { getPlatformSettingsNow } from '@/lib/platform/settings'
import type { TablesUpdate } from '@/lib/db/types'
import { followUp } from '@/lib/follow-up'
import { createAdminClient } from '@/lib/supabase/admin'
import { maybeOne } from '@/lib/supabase/read'
import { loadBillingContext, loadCustomerId } from './data'
import { sendBillingEmails } from './email-jobs'
import { validLockoutDays } from './lapse'
import { offerInputSchema } from './offer'
import { OPERATOR_MOVES, operatorMovesFor, type MoveRule, type OperatorBillingMove } from './state'
import { closeOpenSubscriptionSessions } from './stripe'
import { syncSubscription } from './sync'

/**
 * What an operator does about one business's billing from /ops (src/app/api/operator/billing):
 * the offer and plan, comped or demo, the lockout days, the card deposit fee, whether a lock takes
 * the site down, canceling the subscription, and emailing the owner the link to Settings → Plan.
 * One function so every change is validated the same way and written to the operator log
 * (platform_activity, which the business's own members can't read) with the operator's address. Money moves through Stripe and comes back as events: a cancel
 * is made at Stripe, then read back at once (the same sync the events run).
 */
export { BPS_MAX }

export const operatorBillingAction = z.discriminatedUnion('action', [
  z.object({ action: z.literal('set_offer'), offer: offerInputSchema }),
  z.object({ action: z.literal('remove_offer') }),
  z.object({ action: z.literal('comp'), plan: z.enum(PLANS) }),
  z.object({ action: z.literal('demo') }),
  z.object({ action: z.literal('set_lockout_days'), days: z.number().nullable() }),
  z.object({ action: z.literal('set_deposit_fee'), bps: z.number().int().min(0).max(BPS_MAX) }),
  z.object({ action: z.literal('set_lock_takes_site_down'), value: z.boolean().nullable() }),
  z.object({ action: z.literal('cancel'), when: z.enum(['period_end', 'now']) }),
  z.object({ action: z.literal('send_link') }),
])
export type OperatorBillingAction = z.infer<typeof operatorBillingAction>

/** Which move of the table (state.ts) each action is; the rest change settings, not the state */
const MOVE_OF = { set_offer: 'offer', remove_offer: 'remove_offer', comp: 'comp', demo: 'demo', send_link: 'send_link', cancel: 'cancel' } as const satisfies Partial<Record<OperatorBillingAction['action'], OperatorBillingMove>>
const LOG_NAME = { set_offer: 'offer', remove_offer: 'remove_offer', comp: 'comp', demo: 'demo' } as const
function moveDetails(action: Extract<OperatorBillingAction, { action: keyof typeof LOG_NAME }>): Record<string, string | number | null> {
  if (action.action === 'set_offer') return { plan: action.offer.plan, monthlyCents: action.offer.monthlyCents, setupCents: action.offer.setupCents }
  if (action.action === 'comp') return { plan: action.plan }
  return {}
}

export type OperatorBillingResult = { ok: true } | { ok: false; error: string; status: number }
const fail = (error: string, status = 400): OperatorBillingResult => ({ ok: false, error, status })

export async function runOperatorBillingAction(slug: string, input: unknown, actorEmail: string): Promise<OperatorBillingResult> {
  const parsed = operatorBillingAction.safeParse(input)
  if (!parsed.success) return fail(parsed.error.issues.map((i) => `${i.path.join('.') || 'input'}: ${i.message}`).join('; '))
  const action = parsed.data
  const db = createAdminClient()
  const row = await maybeOne(db.from('businesses').select('id').eq('slug', slug).maybeSingle(), 'business of billing action')
  if (!row) return fail('client not found', 404)
  const business = await loadBusiness(row.id)
  if (!business) return fail('client not found', 404)
  const id = business.id
  const state = business.billing.state
  const { offer: offerNow, subscriptions, context } = await loadBillingContext(db, business, (await getPlatformSettingsNow()).billingLivemode)
  const current = subscriptions[0]
  const log = (name: string, details: Record<string, string | number | boolean | null> = {}) => recordOperatorActivity(id, actorEmail, `operator.billing.${name}`, details)
  // One writer for every business_billing column, so no branch can answer ok after a failed write
  const patchBilling = async (patch: TablesUpdate<'business_billing'>) => {
    const { error } = await db.from('business_billing').update(patch).eq('business_id', id)
    if (error) throw new Error(`billing ${Object.keys(patch).join(', ')}: ${error.message}`)
  }

  const moves = operatorMovesFor(context)
  const move: OperatorBillingMove | undefined = (MOVE_OF as Partial<Record<OperatorBillingAction['action'], OperatorBillingMove>>)[action.action]
  const verdict = move ? moves[move] : null
  if (verdict && !verdict.allowed) return fail(verdict.refusal, 409)

  switch (action.action) {
    case 'set_offer':
    case 'remove_offer':
    case 'comp':
    case 'demo': {
      const rule: MoveRule = OPERATOR_MOVES[MOVE_OF[action.action]]
      if (rule.offer === 'set' && action.action === 'set_offer') {
        const { offer } = action
        const values = { plan: offer.plan, monthly_cents: offer.monthlyCents, setup_cents: offer.setupCents, created_by: actorEmail }
        const { error } = offerNow
          ? await db.from('billing_offers').update({ ...values, version: offerNow.version + 1 }).eq('business_id', id)
          : await db.from('billing_offers').insert({ business_id: id, ...values })
        if (error) throw new Error(`offer: ${error.message}`)
      } else if (rule.offer === 'remove' && offerNow) {
        const { error } = await db.from('billing_offers').delete().eq('business_id', id)
        if (error) throw new Error(`remove offer: ${error.message}`)
      }
      if (action.action === 'comp') {
        const { error } = await db.from('businesses').update({ plan: action.plan }).eq('id', id)
        if (error) throw new Error(`comp plan: ${error.message}`)
      }
      const next = verdict?.allowed ? verdict.next : state
      const patch: TablesUpdate<'business_billing'> = {
        ...(next !== state ? { billing_state: next } : {}),
        // Comped and demo businesses owe nothing: no countdown, no lock
        ...(rule.clearsLapse ? { billing_lapse_at: null, locked_at: null } : {}),
      }
      if (Object.keys(patch).length) await patchBilling(patch)
      await log(LOG_NAME[action.action], moveDetails(action))
      // The offer moved or went: a checkout page opened on the old one can no longer be paid
      if (rule.offer !== 'keep' && (offerNow || rule.offer === 'set')) await closeOpenCheckouts(db, id)
      break
    }
    // The billing numbers are the business's own switches: changed and logged in one transaction
    // (public.operator_update_business), the lock brought in line at once when the days change
    case 'set_lockout_days': {
      if (action.days !== null && !validLockoutDays(action.days)) return fail('days must be a whole number from 0 to 365')
      const done = await updateBusinessOverrides(slug, { lockoutDays: action.days }, actorEmail)
      if (!done.ok) return fail(done.error, done.status)
      break
    }
    case 'set_deposit_fee': {
      const done = await updateBusinessOverrides(slug, { depositFeeBps: action.bps }, actorEmail)
      if (!done.ok) return fail(done.error, done.status)
      break
    }
    case 'set_lock_takes_site_down': {
      const done = await updateBusinessOverrides(slug, { lockTakesSiteDown: action.value }, actorEmail)
      if (!done.ok) return fail(done.error, done.status)
      break
    }
    case 'cancel': {
      if (!current) return fail('no_subscription', 409)
      const handle = getStripe()
      if (!handle || handle.config.livemode !== (await getPlatformSettingsNow()).billingLivemode) return fail('billing_unavailable', 503)
      // Only Stripe's answer decides whether the cancel failed: once Stripe has canceled, the action
      // succeeded, and nothing after it may report otherwise (a retry would find nothing to cancel)
      try {
        if (action.when === 'now') await handle.stripe.subscriptions.cancel(current.id)
        else await handle.stripe.subscriptions.update(current.id, { cancel_at_period_end: true })
      } catch (error) {
        console.error('[billing] operator cancel', stripeErrorSummary(error))
        return fail('stripe_failed', 502)
      }
      await log('cancel', { subscription: current.id, when: action.when })
      // What Stripe now says, read the way an event would have, so the console shows it at once.
      // A follow-up: if it fails, Stripe's own event and the tick's read bring it in, and the
      // emails it calls for are the announce step's
      await followUp('sync after operator cancel', () => syncSubscription(handle, current.id, { onFailure: 'log' }), undefined)
      break
    }
    case 'send_link': {
      if (!offerNow) return fail('no_offer', 409)
      await sendBillingEmails(business, [{ kind: 'billing_offer', occurrence: `${offerNow.version}:${Date.now()}` }])
      await log('send_link', { offerVersion: offerNow.version })
      break
    }
  }
  expireBusiness(id)
  return { ok: true }
}

/**
 * An offer that moved invalidates any checkout page already open on the old one, so the owner
 * can't pay last week's price from a tab they left open. A Stripe hiccup never fails the
 * operator's save: the offer itself is already stored, and starting a checkout closes open
 * sessions again anyway.
 */
async function closeOpenCheckouts(db: ReturnType<typeof createAdminClient>, businessId: string): Promise<void> {
  const handle = getStripe()
  const settings = await getPlatformSettingsNow()
  if (!handle || handle.config.livemode !== settings.billingLivemode) return
  const customerId = await loadCustomerId(db, businessId, settings.billingLivemode)
  if (!customerId) return
  await followUp('close open subscription checkouts', () => closeOpenSubscriptionSessions(handle, customerId), undefined)
}
