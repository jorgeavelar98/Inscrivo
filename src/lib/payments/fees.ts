/**
 * What the platform keeps from a card deposit, on top of Stripe's own processing fee (which the
 * business pays): a share of the charge set per business by the operator (Clients → Billing),
 * in basis points (100 = 1%), sent to Stripe as the charge's `application_fee_amount`.
 */
export function applicationFeeCents(amountCents: number, basisPoints: number): number {
  if (!Number.isInteger(amountCents) || amountCents <= 0 || !Number.isInteger(basisPoints) || basisPoints <= 0) return 0
  // A fee is never the whole charge
  return Math.min(Math.round((amountCents * basisPoints) / 10_000), amountCents - 1)
}
