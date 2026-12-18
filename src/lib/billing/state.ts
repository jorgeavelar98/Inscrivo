import { isOpenStatus } from './statuses'

/**
 * A business's billing state:
 * - `demo`: free, no end date, never locked (every business starts here);
 * - `offered`: the operator set a plan for it; it subscribes when it chooses (still never locked);
 * - `subscribed`: it has paid (or is paying): the lockout rule applies;
 * - `comped`: the operator waived billing; never locked.
 * Only the sync moves a business to `subscribed` (a subscription Stripe reports live).
 */
export const BILLING_STATES = ['demo', 'offered', 'subscribed', 'comped'] as const
export type BillingState = (typeof BILLING_STATES)[number]

export function isBillingState(value: unknown): value is BillingState {
  return typeof value === 'string' && (BILLING_STATES as readonly string[]).includes(value)
}

/** What the operator's moves and the owner's Subscribe are decided from */
export interface BillingContext {
  state: BillingState
  hasOffer: boolean
  /** The current subscription in the billing mode (currentSubscription), if any */
  current: { status: string } | null
}

/** A subscription that still bills or owes: it is changed in Stripe (cancel), never from under it */
const paying = (c: BillingContext) => c.current !== null && isOpenStatus(c.current.status)

/**
 * Can the owner start a new checkout? With an offer, in a state that pays (offered, or subscribed
 * after its subscription ended), and never while a subscription is still open: a struggling one
 * is fixed with the card in the portal, not paid a second time. Comped and demo never pay.
 */
export function canSubscribe(c: BillingContext): boolean {
  return c.hasOffer && (c.state === 'offered' || c.state === 'subscribed') && !paying(c)
}

export type OperatorRefusal = 'has_subscription' | 'no_offer' | 'no_subscription' | 'already_demo'

export interface MoveRule {
  /** Why it can't be done now, or null */
  refuse: (c: BillingContext) => OperatorRefusal | null
  next: (c: BillingContext) => BillingState
  /** What it does to the business's offer: set it, remove it, or leave it */
  offer: 'set' | 'remove' | 'keep'
  /** Ends the countdown and any lock (a business that owes nothing anymore) */
  clearsLapse: boolean
}

/**
 * Everything the operator can do to a business's billing state from /ops, one row per move. The
 * action (operator.ts) runs it and the panel enables its buttons from it, so they can't disagree.
 * Nothing leaves a paying subscription unbilled or untracked: while one is open, only cancel. An
 * ended subscriber stays `subscribed` (its countdown and lock still run) and can be offered a new
 * price to pay. Comped and demo owe nothing, so they drop the offer and the countdown.
 */
export const OPERATOR_MOVES = {
  offer: { refuse: (c) => (paying(c) ? 'has_subscription' : null), next: (c) => (c.state === 'subscribed' ? 'subscribed' : 'offered'), offer: 'set', clearsLapse: false },
  remove_offer: { refuse: (c) => (paying(c) ? 'has_subscription' : !c.hasOffer ? 'no_offer' : null), next: (c) => (c.state === 'offered' ? 'demo' : c.state), offer: 'remove', clearsLapse: false },
  comp: { refuse: (c) => (paying(c) ? 'has_subscription' : null), next: () => 'comped', offer: 'remove', clearsLapse: true },
  demo: { refuse: (c) => (paying(c) ? 'has_subscription' : c.state === 'demo' ? 'already_demo' : null), next: () => 'demo', offer: 'remove', clearsLapse: true },
  send_link: { refuse: (c) => (canSubscribe(c) ? null : 'no_offer'), next: (c) => c.state, offer: 'keep', clearsLapse: false },
  cancel: { refuse: (c) => (paying(c) ? null : 'no_subscription'), next: (c) => c.state, offer: 'keep', clearsLapse: false },
} as const satisfies Record<string, MoveRule>

export type OperatorBillingMove = keyof typeof OPERATOR_MOVES
export const OPERATOR_BILLING_MOVES = Object.keys(OPERATOR_MOVES) as OperatorBillingMove[]

export type MoveVerdict = { allowed: true; next: BillingState } | { allowed: false; refusal: OperatorRefusal }

/** Each move, allowed (with the state it leads to) or refused (with why) */
export function operatorMovesFor(c: BillingContext): Record<OperatorBillingMove, MoveVerdict> {
  const out = {} as Record<OperatorBillingMove, MoveVerdict>
  for (const move of OPERATOR_BILLING_MOVES) {
    const rule: MoveRule = OPERATOR_MOVES[move]
    const refusal = rule.refuse(c)
    out[move] = refusal ? { allowed: false, refusal } : { allowed: true, next: rule.next(c) }
  }
  return out
}
