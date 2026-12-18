import type Stripe from 'stripe'
import { getStripe } from '@/lib/payments/stripe'
import { billingEventResource } from '@/lib/payments/events'
import { processStripeEvent } from '@/lib/payments/webhook-events'
import { eventResponse } from '@/lib/payments/event-response'

/**
 * Stripe webhook for what businesses pay Inscrivo: subscription events on the platform's own
 * account (checkout completed, subscription changes, invoices paid or failed). Verified against
 * this endpoint's own secret, mapped to the subscription it names, then handled once through the
 * event inbox (processStripeEvent), which reads the subscription from Stripe and stores it
 * (src/lib/billing/sync.ts). A failure answers 500 so Stripe retries; the tick retries too. Not
 * rewritten by the proxy (/api/*).
 */
export async function POST(request: Request) {
  const handle = getStripe()
  const secret = handle?.config.billingWebhookSecret
  if (!handle || !secret) return Response.json({ error: 'not configured' }, { status: 503 })

  const signature = request.headers.get('stripe-signature')
  if (!signature) return Response.json({ error: 'missing signature' }, { status: 400 })
  const body = await request.text()
  let event: Stripe.Event
  try {
    event = handle.stripe.webhooks.constructEvent(body, signature, secret)
  } catch {
    return Response.json({ error: 'invalid signature' }, { status: 400 })
  }

  // Another mode's event (a test endpoint pointed at a live deployment, or the reverse)
  if (event.livemode !== handle.config.livemode) return Response.json({ received: true, ignored: 'mode' })
  // A connected account's event belongs to the Connect endpoint, never here
  if (event.account) return Response.json({ received: true, ignored: 'account' })
  const ref = billingEventResource(event.type, event.data.object)
  if (!ref) return Response.json({ received: true, ignored: 'type' })

  return eventResponse(await processStripeEvent(handle, { id: event.id, type: event.type, livemode: event.livemode, account: null, ref }))
}
