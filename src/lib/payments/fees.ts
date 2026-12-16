/**
 * The platform's application fee on a card deposit: what Inscrivo keeps from each charge on a
 * business's Stripe account, on top of Stripe's own processing fee (which the business pays).
 * Decided 2026-12-14: no fee for now. Change the rate here to turn one on.
 */
export const DEPOSIT_FEE = { basisPoints: 0, fixedCents: 0 } as const

export function applicationFeeCents(amountCents: number, fee: { basisPoints: number; fixedCents: number } = DEPOSIT_FEE): number {
  if (!Number.isInteger(amountCents) || amountCents <= 0) return 0
  const cents = Math.round((amountCents * fee.basisPoints) / 10_000) + fee.fixedCents
  return Math.min(Math.max(cents, 0), amountCents)
}
