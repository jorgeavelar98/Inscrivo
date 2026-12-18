import 'server-only'
import { createAdminClient } from '@/lib/supabase/admin'
import { maybeOne } from '@/lib/supabase/read'
import type { StripeHandle } from './stripe'

/**
 * Stores how much of the platform's fee Stripe has given back on a deposit (Payments → History
 * shows it). It is read from Stripe's fee object (`amount_refunded`), never worked out here, so
 * Stripe's own rounding for a partial refund is what the owner sees. Does nothing for a deposit
 * that carried no fee. Safe to repeat; it only ever stores what Stripe says now.
 */
export async function syncFeeReturned(handle: StripeHandle, intentId: string): Promise<void> {
  const admin = createAdminClient()
  const deposit = await maybeOne(
    admin
      .from('payments')
      .select('id, stripe_account_id, application_fee_cents')
      .eq('stripe_payment_intent_id', intentId)
      .eq('kind', 'deposit')
      .eq('livemode', handle.config.livemode)
      .maybeSingle(),
    'deposit for fee return',
  )
  if (!deposit || deposit.application_fee_cents <= 0 || !deposit.stripe_account_id) return
  const intent = await handle.stripe.paymentIntents.retrieve(intentId, { expand: ['latest_charge'] }, { stripeAccount: deposit.stripe_account_id })
  const charge = typeof intent.latest_charge === 'object' ? intent.latest_charge : null
  const feeId = typeof charge?.application_fee === 'string' ? charge.application_fee : charge?.application_fee?.id
  if (!feeId) return
  const fee = await handle.stripe.applicationFees.retrieve(feeId)
  const { error } = await admin.from('payments').update({ application_fee_refunded_cents: fee.amount_refunded }).eq('id', deposit.id)
  if (error) throw new Error(`store fee returned: ${error.message}`)
}
