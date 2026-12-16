import type { ProcessedEvent } from './webhook-events'

/** A Stripe webhook route's answer: 500 on failure, so Stripe delivers the event again. */
export function eventResponse(result: ProcessedEvent): Response {
  switch (result.status) {
    case 'duplicate':
      return Response.json({ received: true, duplicate: true })
    case 'done':
      return Response.json({ received: true, outcome: result.outcome })
    case 'failed':
      return Response.json({ error: 'processing failed' }, { status: 500 })
  }
}
