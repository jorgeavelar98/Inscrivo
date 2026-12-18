import 'server-only'
import { expireBusiness } from '@/lib/cache'
import { loadBusiness } from '@/lib/businesses/load'
import { closeUnpayableSessions } from '@/lib/payments/checkout'
import { followUp, type OnFailure } from '@/lib/follow-up'
import { createAdminClient } from '@/lib/supabase/admin'
import { getPlatformSettingsNow } from '@/lib/platform/settings'
import { billingEmailsFor } from './announce'
import { loadSubscriptions } from './data'
import { sendBillingEmails } from './email-jobs'
import { isLocked } from './lock'

/**
 * Says whatever the business's billing state calls for: its cached pages are refreshed, the emails
 * `billingEmailsFor` asks for are queued, and a locked business's card pages are closed.
 *
 * One function for every caller — a Stripe event's sync, the tick's announce step, an operator's
 * change — because none of them knows anything the others don't: what to say is read from the
 * business, not from the change that brought us here. Running it twice says nothing twice (the
 * outbox keys each email, `closeUnpayableSessions` settles only what is still open), so a caller
 * is free to run it eagerly and leave the tick to run it again.
 *
 * Which transitions happened is no longer decided here at all: `private.apply_billing` and
 * `public.sync_billing_locks` write them to business_activity in the statement that makes them.
 *
 * It is always a follow-up of a change already made, and the caller says what a failure does
 * (`onFailure`, as `followUp`): a Stripe event and the tick's announce step pass 'throw', so the
 * event or the row is retried and the repeat does what was missed (an email already queued is left
 * alone); an operator's action passes 'log', so a failed email never reports a failed change. The
 * row the triggers marked stays due either way, so the tick says it later.
 */
export async function announceBilling(businessId: string, opts: { livemode?: boolean; onFailure: OnFailure }): Promise<void> {
  await followUp('announce billing', async () => {
    const business = await loadBusiness(businessId)
    // Any status, any plan: an email about money that already moved still goes out after a suspension
    if (!business) return
    const livemode = opts.livemode ?? (await getPlatformSettingsNow()).billingLivemode
    const subscriptions = await loadSubscriptions(createAdminClient(), businessId, livemode)

    expireBusiness(businessId)
    const requests = billingEmailsFor({ billing: business.billing, subscriptions })
    if (requests.length) await sendBillingEmails(business, requests)
    // Inside this follow-up, so its failure is the caller's to decide too
    if (isLocked(business.billing)) await closeUnpayableSessions(business, { onFailure: 'throw' })
  }, undefined, opts.onFailure)
}
