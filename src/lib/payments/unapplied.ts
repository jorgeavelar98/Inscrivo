/**
 * Why money that arrived couldn't go onto its booking and was refunded, as the customer is told
 * (pure, tested): the deposit was already paid (the booking stands), the booking could no longer
 * be held (the hold ended and the time was taken, or it was canceled), or anything else. One
 * mapping for the refund email and the pay page, so they always tell the same story.
 */
export type ReturnedKind = 'paid_twice' | 'not_held' | 'other'

export function returnedKind(reason: string): ReturnedKind {
  if (reason === 'already_paid') return 'paid_twice'
  if (reason === 'hold_lost' || reason.startsWith('booking_')) return 'not_held'
  return 'other'
}
