import { cardPayable, type CardAcceptance, type OwedInput } from '@/lib/payments/owed'
import { enabledManualMethods, type BookingSettings } from './settings'
import type { EmailDeposit } from './emails'

/**
 * What every booking email says about the deposit (pure, tested): owed (by the business's manual
 * methods, by card, or both), paid by card, or nothing. Card is offered by the one card rule
 * (cardPayable), as the booking page's "Pay by card" button is, so an email never offers a payment
 * the pay page would refuse, and an estimate's deposit is only asked for once the price is final.
 */
export function emailDeposit(input: {
  booking: OwedInput
  settings: BookingSettings
  /** What the business accepts by card right now (cardAcceptanceCached) */
  cards: CardAcceptance
  /** The booking's pay page; required to offer the card */
  payUrl: string | null
  now?: Date
}): EmailDeposit {
  const { booking, settings } = input
  const p = booking.payment
  const cents = p?.depositCents ?? 0
  const none: EmailDeposit = { cents: 0, collection: 'none', methods: [], payUrl: null }
  if (!p || cents <= 0) return none
  if (p.depositStatus === 'paid' && p.method === 'card') return { cents, collection: 'card', methods: [], payUrl: null }
  if (p.depositStatus !== 'awaiting') return none
  // An estimate's deposit is asked for with the final price, not before
  if (booking.isEstimate) return { cents, collection: 'later', methods: [], payUrl: null }

  const methods = enabledManualMethods(settings).map((method) => ({ method, handle: settings.payments[method].handle, instructions: settings.payments[method].instructions }))
  // A held booking pays on its own pay page; its placed emails wait for that payment
  const card = input.payUrl && cardPayable(booking, input.cards, input.now)?.purpose === 'later' ? input.payUrl : null
  return { cents, collection: methods.length ? 'manual' : 'later', methods, payUrl: card }
}
