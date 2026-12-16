import type Stripe from 'stripe'
import { getStripe } from '@/lib/payments/stripe'
import { paymentEventResource } from '@/lib/payments/events'
import { processStripeEvent } from '@/lib/payments/webhook-events'
import { eventResponse } from '@/lib/payments/event-response'

/**
 * Stripe Connect webhook: payment events on the businesses' own accounts (deposits paid through
 * Checkout, expired sessions, refunds, including ones made in the business's Stripe dashboard,
 * and disputes). Verified against the endpoint's secret, mapped to the Stripe object it names,
 * then handled once through the event inbox (processStripeEvent), which reads that object from
 * Stripe. A failure answers 500 so Stripe retries; the tick retries too. Not rewritten by the
 * proxy (/api/*).
 */
export async function POST(request: Request) {
  const handle = getStripe()
  const secret = handle?.config.connectWebhookSecret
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
  const ref = paymentEventResource(event.type, event.data.object as { id?: string; object?: string })
  // Platform events (no connected account) are not ours to handle here
  if (!ref || !event.account) return Response.json({ received: true, ignored: 'type' })

  return eventResponse(await processStripeEvent(handle, { id: event.id, type: event.type, livemode: event.livemode, account: event.account, ref }))
}
