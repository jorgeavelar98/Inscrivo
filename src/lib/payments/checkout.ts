import 'server-only'
import type Stripe from 'stripe'
import { after } from 'next/server'
import { ActionError } from '@/lib/actions'
import { tenantUrl } from '@/lib/brand'
import type { Business } from '@/lib/businesses/model'
import type { Json } from '@/lib/db/types'
import type { Locale } from '@/lib/i18n/locale'
import { createAdminClient } from '@/lib/supabase/admin'
import { maybeOne } from '@/lib/supabase/read'
import { followUp, type OnFailure } from '@/lib/follow-up'
import { UPCOMING_STATUSES, auditEntry, type BookingStatus, type PaymentSnapshot } from '@/lib/booking/status'
import { notifyBookingPlaced } from '@/lib/booking/notify'
import { bookingIdForToken, primaryDomainOf } from '@/lib/booking/links'
import { changeBookingStatus } from '@/lib/booking/change'
import { notifyDepositPaidLater, notifyRefundSucceeded } from './notify'
import { canChargeCards, getStripeAccount } from './accounts'
import { applicationFeeCents } from './fees'
import { syncFeeReturned } from './fee-return'
import { checkoutExpiresAt, payLaterExpiresAt } from './hold'
import { sessionState } from './events'
import { checkoutReturnUrls, manageTokenFromReturnUrl } from './links'
import { acceptanceOf, cardTermsNow, type CardTerms } from './deposit'
import { ALL_CARDS, cardPayable, paymentPurpose, sessionPayable } from './owed'
import { firstReconcileAt, UNSTARTED_GRACE_MIN } from './reconcile'
import { refundRowStatus } from './refunds'
import { getStripe, stripeErrorSummary, type StripeHandle } from './stripe'
import { stripeRefused } from './stripe-errors'
import { returnedKind, type ReturnedKind } from './unapplied'
import { refundOutcome, type RefundResult } from './refunds'

/**
 * Card deposits through Stripe-hosted Checkout, charged directly on the business's own Stripe
 * account. The amount always comes from the booking row the server wrote, never from the
 * customer. Every Stripe call that moves money carries an idempotency key, and every database
 * change goes through the service-role functions of migration 20261214000100, so the webhook,
 * the pay page and the reconcile job can all apply the same session safely in any order.
 */

const CURRENCY = 'usd'

interface BookingRow {
  id: string
  business_id: string
  type: string
  status: BookingStatus
  reference: string
  starts_at: string | null
  ends_at: string | null
  hold_expires_at: string | null
  payment_snapshot: PaymentSnapshot
  pricing_snapshot: { isEstimate?: boolean } | null
  items_snapshot: { name?: string }[] | null
  customers: { email: string | null } | null
}

async function loadBooking(businessId: string, bookingId: string): Promise<BookingRow | null> {
  const { data, error } = await createAdminClient()
    .from('bookings')
    .select('id, business_id, type, status, reference, starts_at, ends_at, hold_expires_at, payment_snapshot, pricing_snapshot, items_snapshot, customers(email)')
    .eq('business_id', businessId)
    .eq('id', bookingId)
    .maybeSingle()
  if (error) throw new Error(`load booking: ${error.message}`)
  return data as unknown as BookingRow | null
}

/** What the booking owes, as owed.ts reads it */
function owedInput(b: BookingRow) {
  return { status: b.status, payment: b.payment_snapshot, endsAt: b.ends_at, isEstimate: b.pricing_snapshot?.isEstimate ?? false, holdExpiresAt: b.hold_expires_at }
}

/**
 * What the business accepts by card now, and why not where it doesn't (cardTerms), for the one
 * card rule (cardPayable, sessionPayable), read fresh: a payment is never started or kept open on
 * a page's or a cache's copy. Asked for every purpose, a hold included: a locked or suspended
 * business takes no card money at all.
 */
function termsNow(handle: StripeHandle, booking: BookingRow): Promise<CardTerms> {
  return cardTermsNow(booking.business_id, handle.config.livemode)
}

/** Whether an open session may still be paid (sessionPayable), with the business's card state read fresh */
async function stillPayable(handle: StripeHandle, booking: BookingRow | null, sessionCents: number | null, now: Date): Promise<boolean> {
  return booking !== null && sessionPayable(owedInput(booking), sessionCents, acceptanceOf(await termsNow(handle, booking)), now)
}

function requireHandle(): StripeHandle {
  const handle = getStripe()
  if (!handle) throw new ActionError('payments_unavailable')
  return handle
}

async function requireAccount(handle: StripeHandle, businessId: string) {
  const account = await getStripeAccount(createAdminClient(), businessId, handle.config.livemode)
  if (!account || !canChargeCards(account)) throw new ActionError('payments_unavailable')
  return account
}

/**
 * A booking's open card session, as its payments row. There is at most one per booking and mode
 * (payments_one_open_card_session_idx): the row is written before the session is created at
 * Stripe, so `stripe_checkout_session_id` is null while it is being started.
 */
export interface OpenSessionRow {
  id: string
  business_id: string
  booking_id: string
  stripe_checkout_session_id: string | null
  stripe_account_id: string | null
  amount_cents: number
  created_at: string
}

const OPEN_COLUMNS = 'id, business_id, booking_id, stripe_checkout_session_id, stripe_account_id, amount_cents, created_at'

function openSessions() {
  return createAdminClient().from('payments').select(OPEN_COLUMNS).eq('method', 'card').eq('kind', 'deposit').eq('status', 'pending')
}

async function openSessionRow(bookingId: string, livemode: boolean): Promise<OpenSessionRow | null> {
  const { data, error } = await openSessions().eq('booking_id', bookingId).eq('livemode', livemode).maybeSingle()
  if (error) throw new Error(`open session: ${error.message}`)
  return data
}

/** How a session is closed when the caller ends it on purpose (a customer letting the hold go, a disconnect) */
export interface SessionClose {
  bookingStatus: 'expired' | 'canceled'
  actor: 'system' | 'customer'
  reason: string
}

/**
 * Brings one open card session in line with its booking; the one way every caller (the tick,
 * starting a payment, the customer letting a hold go, any change to the booking) handles an open
 * session. A session the booking can no longer take (sessionPayable: what is owed changed, or the
 * hold ended), or one the caller is closing, is expired at Stripe first so it can't take money
 * afterwards; then whatever Stripe says is applied (paid, expired, failed). `outcome: 'open'` means
 * it can still be paid, with `session` to reuse. With `close`, the hold the session kept ends too
 * once the session can no longer take money, whatever state it was in (never started, expired
 * already, closed by someone else): the outcome is then 'paid' (a payment that landed first
 * stands) or 'closed'. A session Stripe wouldn't expire stays 'open', and so does its hold.
 */
export async function settleSession(
  handle: StripeHandle,
  row: OpenSessionRow,
  opts: { hooks: PaidHooks; now?: Date; close?: SessionClose },
): Promise<{ outcome: AppliedOutcome; session: Stripe.Checkout.Session | null }> {
  const now = opts.now ?? new Date()
  if (!row.stripe_checkout_session_id || !row.stripe_account_id) {
    // Never created at Stripe (refused, or the server stopped in between): nobody has its URL. One
    // within the grace may still be being created by another request, which checks the booking
    // again before handing out its URL (startDepositCheckout), so a close can end the hold now
    const abandoned = now.getTime() - new Date(row.created_at).getTime() >= UNSTARTED_GRACE_MIN * 60_000
    if (abandoned) await cancelUnstarted(row.id)
    if (opts.close) return { outcome: await endHold(opts.hooks.business, row.booking_id, opts.close), session: null }
    return { outcome: abandoned ? 'closed' : 'open', session: null }
  }
  const account = row.stripe_account_id
  let session = await retrieveSession(handle, account, row.stripe_checkout_session_id)
  if (session.status === 'open') {
    const booking = await loadBooking(row.business_id, row.booking_id)
    if (opts.close || !(await stillPayable(handle, booking, session.amount_total, now))) {
      await expireSession(handle, account, session.id)
      session = await retrieveSession(handle, account, session.id)
    }
  }
  if (opts.close && session.status === 'expired') {
    await closeSession(session.id, opts.close.bookingStatus, opts.close.actor, opts.close.reason)
    // close_card_session ends the hold with the session; a session someone else closed first left it
    return { outcome: await endHold(opts.hooks.business, row.booking_id, opts.close), session }
  }
  return { outcome: await applySessionState(handle, account, session, opts.hooks), session }
}

/** A session row never created at Stripe is closed, so the booking can start another. */
async function cancelUnstarted(rowId: string): Promise<void> {
  const { error } = await createAdminClient().from('payments').update({ status: 'canceled', unapplied_reason: 'not_started' }).eq('id', rowId).eq('status', 'pending').is('stripe_checkout_session_id', null)
  if (error) throw new Error(`cancel unstarted session: ${error.message}`)
}

/**
 * After any change to a booking (or to a whole business, `bookingId` left out), its open card
 * sessions that can no longer be paid are closed: expired at Stripe, so a customer still on the
 * payment page can't pay a canceled booking, a deposit already received, or an old price. The rows
 * are marked due for the tick first (cheap, in the request), then settled after the response, so
 * the owner's tap doesn't wait for Stripe; if that fails, the tick finishes within minutes. A
 * follow-up: after a request it never fails the change it follows ('log', the default); a caller
 * that is itself retried (the billing announce step, a Stripe event) passes 'throw', so failing to
 * mark the sessions is retried with it.
 */
export async function closeUnpayableSessions(business: Pick<Business, 'id' | 'slug'>, opts: { bookingId?: string; close?: SessionClose; onFailure?: OnFailure } = {}): Promise<void> {
  const handle = getStripe()
  if (!handle) return
  // If this fails and is only logged, the tick still reads the session when it is due
  await followUp('close unpayable sessions', async () => {
    const rows = await markSessionsDue(business.id, handle.config.livemode, opts.bookingId)
    if (rows.length) after(() => settleSessions(handle, business, rows, opts.close))
  }, undefined, opts.onFailure)
}

/** The open card sessions of a business (or one booking), marked due for the tick's next read. */
export async function markSessionsDue(businessId: string, livemode: boolean, bookingId?: string): Promise<OpenSessionRow[]> {
  let query = createAdminClient()
    .from('payments')
    .update({ reconcile_after: new Date().toISOString() })
    .eq('business_id', businessId)
    .eq('method', 'card')
    .eq('kind', 'deposit')
    .eq('status', 'pending')
    .eq('livemode', livemode)
  if (bookingId) query = query.eq('booking_id', bookingId)
  const { data, error } = await query.select(OPEN_COLUMNS)
  if (error) throw new Error(`mark sessions due: ${error.message}`)
  return data ?? []
}

/** settleSession for each row; one failing never stops the others (the tick retries it). */
export async function settleSessions(handle: StripeHandle, business: Pick<Business, 'id' | 'slug'>, rows: readonly OpenSessionRow[], close?: SessionClose): Promise<void> {
  for (const row of rows) {
    try {
      await settleSession(handle, row, { hooks: { business }, close })
    } catch (error) {
      console.error('[checkout] settle session', row.id, error instanceof Error ? error.message : error)
    }
  }
}

/**
 * A Checkout session URL for what the booking owes by card: the open session while it can still be
 * paid, otherwise a new one. Returns `{ paid: true }` when an earlier session turns out to be paid.
 * The payments row is written first and its id keys the Stripe call, so a retry never sends one
 * key with other values, and the unique index keeps one open session per booking.
 */
export async function startDepositCheckout(opts: {
  business: Pick<Business, 'id' | 'slug'>
  bookingId: string
  manageToken: string
  locale: Locale
  now?: Date
}): Promise<{ url: string } | { paid: true }> {
  const now = opts.now ?? new Date()
  const handle = requireHandle()
  const account = await requireAccount(handle, opts.business.id)
  // The token must open this booking (the customer's first link, or one from an email)
  if ((await bookingIdForToken(opts.business.id, opts.manageToken)) !== opts.bookingId) throw new ActionError('not_found')
  const hooks: PaidHooks = { business: opts.business, manageToken: opts.manageToken }

  // The open session: reused while it can still be paid; otherwise applied or closed first
  const reuse = async (): Promise<{ url: string } | { paid: true } | null> => {
    const open = await openSessionRow(opts.bookingId, handle.config.livemode)
    if (!open) return null
    const settled = await settleSession(handle, open, { hooks, now })
    if (settled.outcome === 'paid') return { paid: true }
    if (settled.outcome !== 'open') return null
    if (settled.session?.status === 'open' && settled.session.url) return { url: settled.session.url }
    // Another request is starting it right now
    throw new ActionError('conflict')
  }
  const reused = await reuse()
  if (reused) return reused

  const booking = await loadBooking(opts.business.id, opts.bookingId)
  if (!booking) throw new ActionError('not_found')
  // The one card rule, on the booking and the business as they are now: a deposit owed later is
  // refused once the business stops taking cards, and anything once it is locked or suspended,
  // whatever the page showed. Refused with the business's reason when the booking does owe it
  const terms = await termsNow(handle, booking)
  const owed = cardPayable(owedInput(booking), acceptanceOf(terms), now)
  if (!owed) {
    const due = cardPayable(owedInput(booking), ALL_CARDS, now)
    throw new ActionError((due && terms[due.purpose]) || 'not_available')
  }
  const expiresAt = owed.purpose === 'hold'
    ? booking.hold_expires_at ? checkoutExpiresAt(new Date(booking.hold_expires_at), now) : null
    : payLaterExpiresAt(now)
  if (!expiresAt) throw new ActionError('hold_ended')

  const admin = createAdminClient()
  // The business's rate as it is now (the operator may have just changed it), not what a page showed
  const billing = await maybeOne(admin.from('business_billing').select('deposit_fee_bps').eq('business_id', booking.business_id).maybeSingle(), 'deposit fee of business')
  const fee = applicationFeeCents(owed.cents, billing?.deposit_fee_bps ?? 0)
  const { data: row, error: rowError } = await admin
    .from('payments')
    .insert({
      business_id: booking.business_id,
      booking_id: booking.id,
      provider: 'stripe',
      method: 'card',
      kind: 'deposit',
      amount_cents: owed.cents,
      currency: CURRENCY,
      status: 'pending',
      livemode: handle.config.livemode,
      stripe_account_id: account.accountId,
      application_fee_cents: fee,
      // If the session is never stored on the row, the tick closes it after the grace
      reconcile_after: new Date(now.getTime() + UNSTARTED_GRACE_MIN * 60_000).toISOString(),
    })
    .select(OPEN_COLUMNS)
    .single()
  if (rowError) {
    // Another request started a session for this booking at the same moment
    if (rowError.code === '23505') {
      const raced = await reuse()
      if (raced) return raced
      throw new ActionError('conflict')
    }
    throw new Error(`record session: ${rowError.message}`)
  }

  const domain = await primaryDomainOf(opts.business.id)
  const { successUrl, cancelUrl } = checkoutReturnUrls((path) => tenantUrl(opts.business.slug, path, domain), opts.manageToken)
  const metadata = { booking_id: booking.id, business_id: booking.business_id, reference: booking.reference, payment_id: row.id }
  const name = booking.items_snapshot?.[0]?.name?.trim() || booking.reference

  let session: Stripe.Checkout.Session
  try {
    session = await handle.stripe.checkout.sessions.create(
      {
        mode: 'payment',
        ui_mode: 'hosted_page',
        line_items: [{ quantity: 1, price_data: { currency: CURRENCY, unit_amount: owed.cents, product_data: { name: `${name} · ${booking.reference}` } } }],
        // Card only (Apple Pay and Google Pay included): an async method could settle long after
        // the hold ends
        allowed_payment_method_types: ['card'],
        // Link would add its own bank and Klarna options to a card session (decided 2026-12-14:
        // deposits take cards only)
        wallet_options: { link: { display: 'never' } },
        payment_intent_data: {
          description: `Deposit ${booking.reference}`,
          metadata,
          ...(fee > 0 ? { application_fee_amount: fee } : {}),
        },
        metadata,
        client_reference_id: booking.id,
        ...(booking.customers?.email ? { customer_email: booking.customers.email } : {}),
        locale: opts.locale,
        success_url: successUrl,
        cancel_url: cancelUrl,
        expires_at: expiresAt,
      },
      { stripeAccount: account.accountId, idempotencyKey: `checkout:${row.id}` },
    )
  } catch (error) {
    console.error('[checkout] create session failed:', stripeErrorSummary(error))
    // Nobody has a URL for it: the booking can start another
    await cancelUnstarted(row.id).catch((e) => console.error('[checkout] close unstarted row:', e instanceof Error ? e.message : e))
    throw new ActionError('payments_unavailable')
  }

  const { error } = await admin
    .from('payments')
    .update({ stripe_checkout_session_id: session.id, reconcile_after: firstReconcileAt({ purpose: owed.purpose, sessionExpiresAt: new Date(expiresAt * 1000), now }).toISOString() })
    .eq('id', row.id)
  // The session's URL is only handed out once the row knows it; otherwise it is never paid
  if (error) throw new Error(`record session: ${error.message}`)
  if (!session.url) throw new Error('checkout session without url')
  // A change to the booking while the session was being started (the hold let go in another tab,
  // a new price) couldn't see it. Now that the row knows the session, every later change closes
  // it (changeBookingStatus); one made before is caught here, so the URL is never handed out for
  // what the booking no longer owes.
  const fresh = await loadBooking(opts.business.id, opts.bookingId)
  if (!(await stillPayable(handle, fresh, session.amount_total, now))) {
    await settleSession(handle, { ...row, stripe_checkout_session_id: session.id }, { hooks, now })
    throw new ActionError('not_available')
  }
  return { url: session.url }
}

/**
 * A booking whose Checkout session couldn't be created gives its slot back at once instead of
 * holding it until the hold runs out.
 */
export async function releaseHold(business: Pick<Business, 'id' | 'slug'>, bookingId: string): Promise<void> {
  try {
    await endHold(business, bookingId, { bookingStatus: 'expired', actor: 'system', reason: 'not_started' })
  } catch (error) {
    console.error('[checkout] release hold failed:', error instanceof Error ? error.message : error)
  }
}

/**
 * Ends a booking's card hold (expired or canceled): the one way code here ends a hold, as
 * close_card_session does in the database for a session Stripe knows. Through changeBookingStatus,
 * so its open sessions are closed after it. Refused when the hold already ended some other way:
 * a payment that landed first stands ('paid'), anything else is already 'closed'.
 */
async function endHold(business: Pick<Business, 'id' | 'slug'>, bookingId: string, close: SessionClose): Promise<'paid' | 'closed'> {
  const changed = await changeBookingStatus(business, {
    bookingId,
    expectedStatus: 'awaiting_payment',
    to: close.bookingStatus,
    audit: auditEntry({ actor: close.actor, action: close.bookingStatus === 'canceled' ? 'cancel' : 'expire', from: 'awaiting_payment', to: close.bookingStatus }),
  })
  if (changed.ok) return 'closed'
  const now = await loadBooking(business.id, bookingId)
  return now && UPCOMING_STATUSES.includes(now.status as BookingStatus) ? 'paid' : 'closed'
}

async function expireSession(handle: StripeHandle, accountId: string, sessionId: string): Promise<void> {
  try {
    await handle.stripe.checkout.sessions.expire(sessionId, {}, { stripeAccount: accountId })
  } catch (error) {
    // Already complete or expired: the caller reads the session again
    console.warn('[checkout] expire session:', stripeErrorSummary(error))
  }
}

/**
 * paid: the booking has the money. refunded: money that couldn't be applied is on its way back.
 * refund_due: the same, but Stripe hasn't taken the refund yet (the tick asks again).
 */
export type AppliedOutcome = 'paid' | 'refunded' | 'refund_due' | 'open' | 'closed' | 'failed' | 'ignored'

/** A delayed payment that failed after its session completed: the payment fails and the hold ends. */
export async function failSession(sessionId: string): Promise<void> {
  await closeSession(sessionId, 'expired', 'system', 'payment_failed', 'failed')
}

export interface PaidHooks {
  business: Pick<Business, 'id' | 'slug'>
  /**
   * 'throw' from a Stripe event (syncStripeResource): an email that fails after the payment is
   * recorded fails the event, which is retried until it goes out. Everyone else logs it: the pay
   * page, the tick and the customer's own taps never fail over an email (the event still comes).
   */
  onFailure?: OnFailure
  /** Known on the pay page; read back from the session's success URL otherwise (emails then reuse it) */
  manageToken?: string | null
}

/**
 * Applies what a Checkout session says to its booking: paid → record_card_payment (and refund
 * money that can't be applied), expired → close_card_session. Safe to repeat.
 */
async function applySession(handle: StripeHandle, accountId: string, session: Stripe.Checkout.Session, hooks: PaidHooks): Promise<AppliedOutcome> {
  const bookingId = session.metadata?.booking_id
  const businessId = session.metadata?.business_id
  if (!bookingId || businessId !== hooks.business.id || session.livemode !== handle.config.livemode) return 'ignored'

  if (session.status === 'expired') {
    await closeSession(session.id, 'expired', 'system', 'session_expired')
    return 'closed'
  }
  if (session.payment_status !== 'paid') return 'open'

  const intentId = typeof session.payment_intent === 'string' ? session.payment_intent : session.payment_intent?.id ?? null
  let chargeId: string | null = null
  let feeCents = 0
  if (intentId) {
    // Expanded on the session already (syncCheckoutSession), or read now
    const intent = typeof session.payment_intent === 'object' && session.payment_intent
      ? session.payment_intent
      : await handle.stripe.paymentIntents.retrieve(intentId, {}, { stripeAccount: accountId })
    chargeId = typeof intent.latest_charge === 'string' ? intent.latest_charge : intent.latest_charge?.id ?? null
    feeCents = intent.application_fee_amount ?? 0
  }
  const { data, error } = await createAdminClient().rpc('record_card_payment', {
    p: {
      booking_id: bookingId,
      business_id: businessId,
      livemode: session.livemode,
      account_id: accountId,
      session_id: session.id,
      payment_intent_id: intentId,
      charge_id: chargeId,
      amount_cents: session.amount_total,
      currency: session.currency,
      application_fee_cents: feeCents,
    } as unknown as Json,
  })
  if (error) throw new Error(`record card payment: ${error.message}`)
  const result = data as unknown as RecordedPayment

  if (result.outcome === 'needs_refund' && result.payment_id) {
    const refund = await refundUnapplied(handle, { accountId, paymentId: result.payment_id, intentId, dueCents: result.due_cents ?? 0, reason: result.reason ?? 'unapplied' })
    return refundOutcome(refund) === 'sent' ? 'refunded' : 'refund_due'
  }
  if (result.outcome === 'duplicate' && !result.applied) return 'refunded'
  if (result.outcome === 'paid' || result.outcome === 'reinstated' || result.outcome === 'duplicate') {
    await afterPaymentApplied(result, { businessId, bookingId, amountCents: session.amount_total ?? 0, manageToken: hooks.manageToken ?? manageTokenFromReturnUrl(session.success_url), hooks })
    return 'paid'
  }
  console.warn(`[checkout] session ${session.id}: ${result.outcome}`)
  return 'ignored'
}

/**
 * Reads a Checkout session from Stripe now and applies what it says: the one way every caller
 * (the webhook, the tick, the pay page) brings a session's payment into the booking. A delayed
 * payment that failed (sessionState) fails the payment and ends the hold.
 */
export async function syncCheckoutSession(handle: StripeHandle, accountId: string, sessionId: string, hooks: PaidHooks): Promise<AppliedOutcome> {
  return applySessionState(handle, accountId, await retrieveSession(handle, accountId, sessionId), hooks)
}

/** syncCheckoutSession for a session the caller has just read (retrieveSession). */
export async function applySessionState(handle: StripeHandle, accountId: string, session: Stripe.Checkout.Session, hooks: PaidHooks): Promise<AppliedOutcome> {
  if (sessionState(session) === 'failed') {
    const bookingId = session.metadata?.booking_id
    if (!bookingId || session.metadata?.business_id !== hooks.business.id || session.livemode !== handle.config.livemode) return 'ignored'
    await failSession(session.id)
    return 'failed'
  }
  return applySession(handle, accountId, session, hooks)
}

/** A session with its PaymentIntent expanded (sessionState and the charge id need it). */
export function retrieveSession(handle: StripeHandle, accountId: string, sessionId: string): Promise<Stripe.Checkout.Session> {
  return handle.stripe.checkout.sessions.retrieve(sessionId, { expand: ['payment_intent'] }, { stripeAccount: accountId })
}

/** record_card_payment's answer */
interface RecordedPayment {
  outcome: 'paid' | 'reinstated' | 'duplicate' | 'needs_refund' | 'unknown_session' | 'mismatch'
  /** The booking's status before this payment (on a duplicate: from its audit entry) */
  from?: string | null
  reason?: string
  payment_id?: string
  /** needs_refund: what is still to be set aside for refunds */
  due_cents?: number
  /** duplicate: the payment went onto the booking (not money waiting to go back) */
  applied?: boolean
}

/**
 * What follows a payment applied to its booking: a hold that became a booking sends its "placed"
 * emails; a deposit paid later tells both sides it was paid. Runs on every repeat too (a
 * duplicate payment queues nothing new: each email has one row in the outbox). From a Stripe
 * event (`hooks.onFailure` 'throw') failing to queue an email fails the event, and its retry, a
 * duplicate, queues what is missing; an email that fails to send is retried by the tick.
 */
async function afterPaymentApplied(result: RecordedPayment, opts: { businessId: string; bookingId: string; amountCents: number; manageToken: string | null; hooks: PaidHooks }) {
  const { businessId, bookingId, manageToken, hooks } = opts
  if (!result.from) return
  // The same rule record_card_payment applies: a hold it placed, or a deposit paid later
  if (paymentPurpose(result.from) === 'hold') {
    await notifyBookingPlaced({ businessId, bookingId, token: manageToken, onFailure: hooks.onFailure })
  } else if (result.payment_id) {
    await notifyDepositPaidLater({ businessId, bookingId, paymentId: result.payment_id, amountCents: opts.amountCents, token: manageToken, onFailure: hooks.onFailure })
  }
}

async function closeSession(sessionId: string, bookingStatus: 'expired' | 'canceled', actor: 'system' | 'customer', reason: string, paymentStatus: 'canceled' | 'failed' = 'canceled') {
  const { error } = await createAdminClient().rpc('close_card_session', {
    p: { session_id: sessionId, payment_status: paymentStatus, booking_status: bookingStatus, actor, reason } as unknown as Json,
  })
  if (error) throw new Error(`close card session: ${error.message}`)
}

/**
 * Money that arrived but couldn't be applied (the hold was lost, the booking was canceled, the
 * deposit was already paid) goes back in full. `dueCents` comes from the database (what isn't set
 * aside for refunds yet), so a repeat only asks for what is still missing; one that finds the
 * money already set aside stops there.
 */
export async function refundUnapplied(handle: StripeHandle, opts: { accountId: string; paymentId: string; intentId: string | null; dueCents: number; reason: string }): Promise<RefundResult> {
  if (opts.dueCents <= 0) return 'pending'
  return issueRefund(handle, { accountId: opts.accountId, paymentId: opts.paymentId, intentId: opts.intentId, amountCents: opts.dueCents, actor: 'system', note: opts.reason })
}

export type { RefundResult }

/**
 * Returns money from a card deposit. reserve_refund sets the amount aside first (under a lock, so
 * refunds together never exceed what was paid), its row's id is Stripe's idempotency key and goes
 * in the refund's metadata (the webhook matches it), then settle_refund records Stripe's answer.
 */
export async function issueRefund(
  handle: StripeHandle,
  opts: { accountId: string; paymentId: string; intentId: string | null; amountCents: number; actor: 'system' | 'owner' | 'operator' | 'customer'; actorId?: string | null; note?: string | null },
): Promise<RefundResult> {
  if (!opts.intentId) throw new Error('refund of a payment without a payment intent')
  const { data: refundRowId, error } = await createAdminClient().rpc('reserve_refund', {
    p_payment_id: opts.paymentId,
    p_amount: opts.amountCents,
    p_actor: opts.actor,
    ...(opts.actorId ? { p_actor_id: opts.actorId } : {}),
    ...(opts.note ? { p_note: opts.note } : {}),
  })
  if (error) {
    if (error.message.includes('REFUND_TOO_LARGE')) return 'too_large'
    throw new Error(`reserve refund: ${error.message}`)
  }
  return sendReservedRefund(handle, { id: String(refundRowId), accountId: opts.accountId, intentId: opts.intentId, amountCents: opts.amountCents, note: opts.note ?? null })
}

export interface ReservedRefund {
  /** The refund row reserve_refund wrote: also Stripe's idempotency key and the refund's metadata */
  id: string
  accountId: string
  intentId: string
  amountCents: number
  note: string | null
}

/**
 * Asks Stripe for a refund already set aside, and records the answer. If Stripe clearly refused,
 * the row is marked failed (the money can be refunded again). If the answer was lost (a timeout,
 * a 5xx), the refund may exist at Stripe: the row stays pending, its money set aside, until the
 * webhook or the tick (retryUnsentRefund) finds out. Once Stripe has answered, its answer is the
 * result, even if recording it fails here (recordAnswer).
 */
export async function sendReservedRefund(handle: StripeHandle, row: ReservedRefund): Promise<RefundResult> {
  let refund: Stripe.Refund
  const fetchedAt = new Date()
  // A deposit that carried the platform's fee gives it back with the refund (in proportion for a
  // partial one). Asked only then: a charge with no fee has nothing to give back
  const carried = await maybeOne(
    createAdminClient().from('payments').select('application_fee_cents').eq('stripe_payment_intent_id', row.intentId).eq('kind', 'deposit').eq('livemode', handle.config.livemode).maybeSingle(),
    'fee of refunded deposit',
  )
  const giveFeeBack = (carried?.application_fee_cents ?? 0) > 0
  try {
    refund = await handle.stripe.refunds.create(
      { payment_intent: row.intentId, amount: row.amountCents, reason: 'requested_by_customer', ...(giveFeeBack ? { refund_application_fee: true } : {}), metadata: { refund_row_id: row.id, ...(row.note ? { reason: row.note.slice(0, 200) } : {}) } },
      { stripeAccount: row.accountId, idempotencyKey: `refund:${row.id}` },
    )
  } catch (stripeError) {
    if (!stripeRefused(stripeError)) {
      console.error('[refund] no answer from Stripe, left pending:', stripeErrorSummary(stripeError))
      return 'pending'
    }
    console.error('[refund] Stripe refused:', stripeErrorSummary(stripeError))
    // No refund exists at Stripe. Until the refusal is recorded the row stays set aside, and the
    // tick asks Stripe again: to the owner it is still on its way, so they don't refund twice
    const recorded = await recordAnswer(handle, { refundRowId: row.id, intentId: row.intentId, amountCents: row.amountCents, status: 'failed', fetchedAt })
    return recorded ? 'failed' : 'pending'
  }
  return settleStripeAnswer(handle, row, refund, fetchedAt)
}

/**
 * A refund row set aside that Stripe never answered for: finds the refund at Stripe by its
 * metadata (so this works after Stripe's idempotency keys expire), or asks for it again under the
 * same idempotency key.
 */
export async function retryUnsentRefund(handle: StripeHandle, row: ReservedRefund): Promise<RefundResult> {
  const fetchedAt = new Date()
  const existing = await handle.stripe.refunds.list({ payment_intent: row.intentId, limit: 100 }, { stripeAccount: row.accountId })
  const made = existing.data.find((r) => r.metadata?.refund_row_id === row.id)
  if (made) return settleStripeAnswer(handle, row, made, fetchedAt)
  return sendReservedRefund(handle, row)
}

async function settleStripeAnswer(handle: StripeHandle, row: ReservedRefund, refund: Stripe.Refund, fetchedAt: Date): Promise<RefundResult> {
  const status = refundRowStatus(refund.status)
  await recordAnswer(handle, { refundRowId: row.id, stripeRefundId: refund.id, intentId: row.intentId, amountCents: refund.amount, status, fetchedAt })
  return status === 'canceled' ? 'failed' : status
}

/**
 * Records Stripe's answer for one of our refunds; false when recording failed (the database
 * briefly unreachable). That never fails the refund: a refund Stripe made is what happened (an
 * error here would tell the owner it failed, and their retry would refund the customer twice).
 * The row then stays pending, its money still set aside so nothing else can refund it, and the
 * webhook or the tick records it (resendUnansweredRefunds finds the refund at Stripe by its
 * metadata, or asks again when Stripe made none).
 */
async function recordAnswer(handle: StripeHandle, answer: Parameters<typeof settleRefund>[1]): Promise<boolean> {
  try {
    await settleRefund(handle, answer)
    return true
  } catch (error) {
    console.error('[refund] Stripe answered, recording it failed; the tick records it:', error instanceof Error ? error.message : error)
    return false
  }
}

/**
 * Records a refund's state as read from Stripe (settle_refund), and emails the customer when it
 * has just gone through. Every path that learns a refund's state comes through here: our own
 * refunds as Stripe answers them, the tick's retries and the webhook's sync. `fetchedAt` is when
 * the Stripe read started, so a slower, older read never overwrites a newer one.
 */
export async function settleRefund(
  handle: StripeHandle,
  r: { refundRowId?: string | null; stripeRefundId?: string | null; intentId: string; amountCents: number; status: ReturnType<typeof refundRowStatus>; fetchedAt: Date },
  /** 'throw' from a Stripe event: a failed refund email fails the event, which is retried */
  onFailure: OnFailure = 'log',
): Promise<void> {
  const { data: settled, error } = await createAdminClient().rpc('settle_refund', {
    p: {
      ...(r.refundRowId ? { refund_row_id: r.refundRowId } : {}),
      ...(r.stripeRefundId ? { stripe_refund_id: r.stripeRefundId } : {}),
      payment_intent_id: r.intentId,
      amount_cents: r.amountCents,
      status: r.status,
      livemode: handle.config.livemode,
      fetched_at: r.fetchedAt.toISOString(),
    } as unknown as Json,
  })
  if (error) throw new Error(`settle refund: ${error.message}`)
  // What the customer must hear goes first: their refund email is queued before any bookkeeping,
  // so a bookkeeping read that fails can't hold it back
  await afterSettle(settled, onFailure)
  // What Stripe gave back of the platform's fee with it, for Payments → History: read from Stripe,
  // never worked out here, and never failing the refund. From a Stripe event a failure fails the
  // event, which is retried (the email above is already queued, and is sent once)
  if (r.status === 'succeeded') await followUp('fee returned', () => syncFeeReturned(handle, r.intentId), undefined, onFailure)
}

/** What the pay page learns from syncing a booking's session */
export interface SyncedSession {
  outcome: AppliedOutcome
  /** Money refunded because it couldn't go onto the booking: why, as the customer is told */
  returned: ReturnedKind | null
}

/**
 * The pay page's view of a booking's card payment: reads the latest session from Stripe and
 * applies it (so a paid booking shows as paid without waiting for the webhook).
 */
export async function syncBookingSession(opts: PaidHooks & { bookingId: string; sessionId?: string | null }): Promise<SyncedSession | null> {
  const handle = getStripe()
  if (!handle) return null
  const admin = createAdminClient()
  let query = admin.from('payments').select('stripe_checkout_session_id, stripe_account_id').eq('booking_id', opts.bookingId).eq('business_id', opts.business.id).eq('method', 'card').eq('kind', 'deposit').eq('livemode', handle.config.livemode)
  query = opts.sessionId ? query.eq('stripe_checkout_session_id', opts.sessionId) : query.eq('status', 'pending')
  const data = await maybeOne(query.order('created_at', { ascending: false }).limit(1).maybeSingle(), 'booking session')
  if (!data?.stripe_checkout_session_id || !data.stripe_account_id) return null
  const outcome = await syncCheckoutSession(handle, data.stripe_account_id, data.stripe_checkout_session_id, opts)
  let returned: ReturnedKind | null = null
  if (outcome === 'refunded' || outcome === 'refund_due') {
    const row = await maybeOne(admin.from('payments').select('unapplied_reason').eq('stripe_checkout_session_id', data.stripe_checkout_session_id).maybeSingle(), 'returned payment')
    returned = returnedKind(row?.unapplied_reason ?? '')
  }
  return { outcome, returned }
}

/**
 * The customer gives up a held booking from the pay page: its open session is closed at Stripe
 * first (so it can't be paid afterwards), then the hold is let go. A session that was paid in the
 * meantime is applied instead.
 */
export async function cancelHeldBooking(opts: PaidHooks & { bookingId: string }): Promise<'canceled' | 'paid'> {
  const handle = requireHandle()
  const booking = await loadBooking(opts.business.id, opts.bookingId)
  if (!booking) throw new ActionError('not_found')
  if (booking.status !== 'awaiting_payment') throw new ActionError('not_available')
  const open = await openSessionRow(booking.id, handle.config.livemode)
  // Closing the session ends the hold with it (settleSession); without one, the hold is let go
  // like any change, and a session started meanwhile sees it before its URL is handed out
  const outcome = open ? (await settleSession(handle, open, { hooks: opts, close: LET_GO })).outcome : await endHold(opts.business, booking.id, LET_GO)
  if (outcome === 'paid') return 'paid'
  if (outcome === 'closed') return 'canceled'
  // Stripe didn't expire the session (it didn't answer): its page could still take the money, so
  // the time stays held and the customer tries again; it ends anyway when the hold runs out
  if (outcome === 'open') throw new ActionError('unknown')
  // The session took money that couldn't be applied (refunded): the hold still ends
  return (await endHold(opts.business, booking.id, LET_GO)) === 'paid' ? 'paid' : 'canceled'
}

const LET_GO: SessionClose = { bookingStatus: 'canceled', actor: 'customer', reason: 'customer_canceled' }

/**
 * settle_refund's answer: a refund that has gone through is emailed to the customer. Asked on
 * every settle, not only the one that saw it succeed, so a repeat sends it if an earlier try
 * failed (notifyRefundSucceeded checks the refund and sends once).
 */
async function afterSettle(settled: unknown, onFailure: OnFailure): Promise<void> {
  const r = settled as { outcome?: string; refund_row_id?: string } | null
  if (r?.outcome === 'ok' && r.refund_row_id) await notifyRefundSucceeded(r.refund_row_id, onFailure)
}
