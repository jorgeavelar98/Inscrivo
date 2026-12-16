import { getStripe } from '@/lib/payments/stripe'
import { accountEventResource } from '@/lib/payments/events'
import { processStripeEvent } from '@/lib/payments/webhook-events'
import { eventResponse } from '@/lib/payments/event-response'

/**
 * Stripe v2 event destination for connected-account changes (thin events): onboarding progress,
 * capability changes, closure. The event names the account; it goes through the event inbox
 * (processStripeEvent), which reads the account from Stripe and stores its status
 * (src/lib/payments/accounts.ts). Not rewritten by the proxy (/api/*).
 */
export async function POST(request: Request) {
  const handle = getStripe()
  const secret = handle?.config.accountEventsSecret
  if (!handle || !secret) return Response.json({ error: 'not configured' }, { status: 503 })

  const signature = request.headers.get('stripe-signature')
  if (!signature) return Response.json({ error: 'missing signature' }, { status: 400 })
  const body = await request.text()
  let notification: ReturnType<typeof handle.stripe.parseEventNotification>
  try {
    notification = handle.stripe.parseEventNotification(body, signature, secret)
  } catch {
    return Response.json({ error: 'invalid signature' }, { status: 400 })
  }

  // Another mode's event (a test destination pointed at a live deployment, or the reverse)
  if (notification.livemode !== handle.config.livemode) return Response.json({ received: true, ignored: 'mode' })
  const related = 'related_object' in notification ? (notification.related_object as { id?: string } | null) : null
  const ref = accountEventResource(notification.type, related?.id)
  if (!ref) return Response.json({ received: true, ignored: 'type' })

  return eventResponse(await processStripeEvent(handle, { id: notification.id, type: notification.type, livemode: notification.livemode, account: ref.id, ref }))
}
