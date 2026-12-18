import { describe, expect, it } from 'vitest'
import { getEntitlements, lockedEntitlements, planOf } from '@/lib/entitlements'
import { currentSubscription, extraBillingSubscriptions, lapseCause, rankSubscriptions, unlockCause } from './current'
import { DAY_MS, effectiveLockoutDays, lapseSince, lapseState, lockAt, validLockoutDays } from './lapse'
import { billingBanner, siteVisible } from './lock'
import { firstInvoiceCents, offerCharges, offerInputSchema } from './offer'
import { planFromStripe } from './plans'
import { BILLING_STATES, OPERATOR_MOVES, canSubscribe, operatorMovesFor, type BillingContext, type BillingState } from './state'
import { SUBSCRIPTION_STATUSES, billsOrOwes, isLiveStatus, isOpenStatus, lapseReasonOf, statusEffect, subscriptionDate } from './statuses'

const NOW = new Date('2026-12-20T12:00:00Z')
const daysAgo = (n: number) => new Date(NOW.getTime() - n * DAY_MS)
const iso = (n: number) => daysAgo(n).toISOString()

describe('plans and entitlements', () => {
  it('basic is the website only; standard adds booking and deposits; pro adds priority support', () => {
    const basic = getEntitlements('basic', null)
    expect(basic).toMatchObject({ website: true, customDomain: true, booking: false, deposits: false })
    expect(getEntitlements('standard', null)).toMatchObject({ booking: true, deposits: true, prioritySupport: false })
    expect(getEntitlements('pro', null)).toMatchObject({ booking: true, deposits: true, prioritySupport: true })
  })

  it('custom starts from standard and takes the operator’s overrides', () => {
    expect(getEntitlements('custom', null)).toEqual(getEntitlements('standard', null))
    expect(getEntitlements('custom', { deposits: false, staffCount: 3, nonsense: true })).toMatchObject({ booking: true, deposits: false, staffCount: 3 })
  })

  it('maps the plans stored before billing: free is custom (it granted everything), starter is standard', () => {
    expect(planOf('free')).toBe('custom')
    expect(planOf('starter')).toBe('standard')
    expect(planOf('???')).toBe('custom')
    expect(getEntitlements('free', null)).toEqual(getEntitlements('custom', null))
  })

  it('a locked business keeps its website but loses booking and deposits', () => {
    const locked = lockedEntitlements(getEntitlements('pro', null))
    expect(locked).toMatchObject({ website: true, customDomain: true, booking: false, deposits: false, prioritySupport: true })
  })
})

describe('statuses', () => {
  it('live is active or trialing; open is everything not ended', () => {
    expect(['active', 'trialing'].every(isLiveStatus)).toBe(true)
    expect(['past_due', 'unpaid', 'paused', 'incomplete'].some(isLiveStatus)).toBe(false)
    expect(['past_due', 'unpaid', 'paused', 'incomplete', 'active'].every(isOpenStatus)).toBe(true)
    expect(isOpenStatus('canceled')).toBe(false)
    expect(isOpenStatus('incomplete_expired')).toBe(false)
    expect(isOpenStatus(null)).toBe(false)
  })

  it('an unfinished checkout and an unknown status never start a lapse', () => {
    expect(statusEffect('incomplete')).toBe('none')
    expect(statusEffect('incomplete_expired')).toBe('none')
    expect(statusEffect('something_new')).toBe('none')
    expect(statusEffect('past_due')).toBe('lapsing')
    expect(statusEffect('canceled')).toBe('ended')
  })
})

describe('lapse rule', () => {
  it('is ok without a lapse, a warning before the lockout days, locked from the day they end', () => {
    expect(lapseState({ lapseAt: null, lockoutDays: 14, now: NOW })).toEqual({ kind: 'ok' })
    const warning = lapseState({ lapseAt: daysAgo(3), lockoutDays: 14, now: NOW })
    expect(warning).toMatchObject({ kind: 'warning', daysLeft: 11 })
    expect(lapseState({ lapseAt: daysAgo(14), lockoutDays: 14, now: NOW }).kind).toBe('locked')
    expect(lapseState({ lapseAt: daysAgo(30), lockoutDays: 14, now: NOW }).kind).toBe('locked')
  })

  it('rounds the days left up, and zero lockout days locks at once', () => {
    expect(lapseState({ lapseAt: new Date(NOW.getTime() - 13.5 * DAY_MS), lockoutDays: 14, now: NOW })).toMatchObject({ kind: 'warning', daysLeft: 1 })
    expect(lapseState({ lapseAt: NOW, lockoutDays: 0, now: NOW }).kind).toBe('locked')
    expect(lockAt(NOW, 2).getTime()).toBe(NOW.getTime() + 2 * DAY_MS)
  })

  it('starts the clock when the sync sees the lapse, or when a canceled subscription ended', () => {
    expect(lapseSince({ status: 'past_due', endedAt: null }, NOW)).toEqual(NOW)
    expect(lapseSince({ status: 'canceled', endedAt: daysAgo(2) }, NOW)).toEqual(daysAgo(2))
    expect(lapseSince({ status: 'canceled', endedAt: null }, NOW)).toEqual(NOW)
    expect(lapseSince({ status: 'active', endedAt: null }, NOW)).toBeNull()
    expect(lapseSince({ status: 'incomplete', endedAt: null }, NOW)).toBeNull()
  })

  it('uses the business’s own days over the platform default', () => {
    expect(effectiveLockoutDays({ lockoutDays: null }, 14)).toBe(14)
    expect(effectiveLockoutDays({ lockoutDays: 0 }, 14)).toBe(0)
    expect(effectiveLockoutDays({ lockoutDays: 30 }, 14)).toBe(30)
    expect([0, 14, 365].every(validLockoutDays)).toBe(true)
    expect([-1, 366, 1.5, '3', null].some(validLockoutDays)).toBe(false)
  })
})

describe('the owner’s banner and the public site', () => {
  const base = { lapseAt: iso(3), lockedAt: null }
  it('only a subscribed business has a warning or a lock', () => {
    for (const state of ['demo', 'offered', 'comped'] as const) expect(billingBanner({ state, ...base }, 14, NOW)).toEqual({ kind: 'ok' })
    expect(billingBanner({ state: 'subscribed', ...base }, 14, NOW).kind).toBe('warning')
    expect(billingBanner({ state: 'subscribed', lapseAt: iso(20), lockedAt: iso(6) }, 14, NOW).kind).toBe('locked')
  })

  it('a locked site stays up unless lock-takes-site-down is on (business setting first, then the platform’s)', () => {
    const locked = { status: 'active', lockedAt: iso(1), lockTakesSiteDown: null }
    expect(siteVisible(locked, false)).toBe(true)
    expect(siteVisible(locked, true)).toBe(false)
    expect(siteVisible({ ...locked, lockTakesSiteDown: false }, true)).toBe(true)
    expect(siteVisible({ ...locked, lockTakesSiteDown: true }, false)).toBe(false)
    expect(siteVisible({ ...locked, lockedAt: null, lockTakesSiteDown: true }, true)).toBe(true)
    expect(siteVisible({ status: 'suspended', lockedAt: null, lockTakesSiteDown: false }, false)).toBe(false)
  })
})

describe('which subscription is current', () => {
  const sub = (id: string, status: string, createdDaysAgo: number) => ({ id, status, createdAt: daysAgo(createdDaysAgo).toISOString() })

  it('live first, then overdue, then unpaid, then ended; the oldest among those that bill, the newest among the rest', () => {
    const rows = [sub('old-live', 'active', 30), sub('ended', 'canceled', 1), sub('new-past-due', 'past_due', 2), sub('old-past-due', 'unpaid', 9), sub('draft', 'incomplete', 0), sub('new-live', 'trialing', 5), sub('older-ended', 'canceled', 40)]
    expect(rankSubscriptions(rows).map((r) => r.id)).toEqual(['old-live', 'new-live', 'old-past-due', 'new-past-due', 'draft', 'ended', 'older-ended'])
    expect(currentSubscription(rows)?.id).toBe('old-live')
    expect(currentSubscription([])).toBeNull()
  })

  it('a second payment never replaces the live one on file; it takes over only when the first ends', () => {
    expect(currentSubscription([sub('a', 'active', 10), sub('b', 'active', 1)])?.id).toBe('a')
    expect(currentSubscription([sub('a', 'canceled', 10), sub('b', 'active', 1)])?.id).toBe('b')
    expect(currentSubscription([sub('a', 'active', 10), sub('b', 'incomplete', 0)])?.id).toBe('a')
  })

  it('a live subscription beats an overdue one, whichever is older', () => {
    expect(currentSubscription([sub('a', 'past_due', 1), sub('b', 'active', 20)])?.id).toBe('b')
    expect(currentSubscription([sub('a', 'past_due', 30), sub('b', 'active', 2)])?.id).toBe('b')
  })

  it('breaks exact ties by id, so the answer never wobbles', () => {
    expect(currentSubscription([sub('a', 'active', 1), sub('b', 'active', 1)])?.id).toBe('b')
    expect(currentSubscription([sub('b', 'active', 1), sub('a', 'active', 1)])?.id).toBe('b')
  })

  it('reports the other billing subscriptions, not an unfinished checkout or an ended one', () => {
    const rows = [sub('a', 'active', 5), sub('b', 'active', 1), sub('c', 'past_due', 3), sub('d', 'incomplete', 0), sub('e', 'canceled', 9)]
    expect(extraBillingSubscriptions(rows).map((r) => r.id).sort()).toEqual(['b', 'c'])
    expect(extraBillingSubscriptions([sub('a', 'active', 5)])).toEqual([])
  })
})

describe('offers', () => {
  it('a fixed plan carries no amounts', () => {
    expect(offerInputSchema.parse({ plan: 'standard' })).toEqual({ plan: 'standard', monthlyCents: null, setupCents: null })
    expect(offerInputSchema.safeParse({ plan: 'standard', monthlyCents: 9900 }).success).toBe(false)
    expect(offerInputSchema.safeParse({ plan: 'basic', setupCents: 100 }).success).toBe(false)
  })

  it('a custom offer needs a monthly amount; no setup fee is null', () => {
    expect(offerInputSchema.parse({ plan: 'custom', monthlyCents: 2500 })).toEqual({ plan: 'custom', monthlyCents: 2500, setupCents: null })
    expect(offerInputSchema.parse({ plan: 'custom', monthlyCents: 2500, setupCents: 0 }).setupCents).toBeNull()
    expect(offerInputSchema.parse({ plan: 'custom', monthlyCents: 2500, setupCents: 15000 }).setupCents).toBe(15000)
    expect(offerInputSchema.safeParse({ plan: 'custom' }).success).toBe(false)
  })

  it('rejects fractions, tiny and huge amounts, and unknown plans', () => {
    for (const monthlyCents of [25.5, 50, 0, -100, 1_000_001]) expect(offerInputSchema.safeParse({ plan: 'custom', monthlyCents }).success).toBe(false)
    expect(offerInputSchema.safeParse({ plan: 'custom', monthlyCents: 2500, setupCents: -1 }).success).toBe(false)
    expect(offerInputSchema.safeParse({ plan: 'free', monthlyCents: 2500 }).success).toBe(false)
  })

  it('charges: custom from the offer, fixed from the Stripe prices (none found means none)', () => {
    const custom = { plan: 'custom' as const, monthlyCents: 2500, setupCents: 10000 }
    expect(offerCharges(custom, null)).toEqual({ monthlyCents: 2500, setupCents: 10000 })
    const standard = { plan: 'standard' as const, monthlyCents: null, setupCents: null }
    expect(offerCharges(standard, null)).toBeNull()
    expect(offerCharges(standard, { monthlyCents: 9900, setupCents: 69900 })).toEqual({ monthlyCents: 9900, setupCents: 69900 })
    expect(firstInvoiceCents({ monthlyCents: 9900, setupCents: 69900 })).toBe(79800)
    expect(firstInvoiceCents({ monthlyCents: 2500, setupCents: null })).toBe(2500)
  })

  it('finds a subscription’s plan from its metadata, else its price’s lookup key', () => {
    expect(planFromStripe({ metadataPlan: 'custom' })).toBe('custom')
    expect(planFromStripe({ metadataPlan: 'nope', lookupKey: 'inscrivo_pro_monthly' })).toBe('pro')
    expect(planFromStripe({ lookupKey: 'inscrivo_basic_monthly' })).toBe('basic')
    expect(planFromStripe({ lookupKey: 'inscrivo_basic_setup' })).toBeNull()
    expect(planFromStripe({})).toBeNull()
  })
})

describe('what the operator can do, and when the owner can subscribe', () => {
  const ctx = (state: BillingState, current: string | null, hasOffer = true): BillingContext => ({ state, hasOffer, current: current ? { status: current } : null })
  const verdicts = (c: BillingContext) => Object.fromEntries(Object.entries(operatorMovesFor(c)).map(([m, v]) => [m, v.allowed ? v.next : `refused:${v.refusal}`]))

  it('while a subscription is open, only cancel: nothing is changed from under it', () => {
    for (const status of SUBSCRIPTION_STATUSES.filter((s) => isOpenStatus(s))) {
      expect(verdicts(ctx('subscribed', status))).toEqual({
        offer: 'refused:has_subscription', remove_offer: 'refused:has_subscription', comp: 'refused:has_subscription',
        demo: 'refused:has_subscription', send_link: 'refused:no_offer', cancel: 'subscribed',
      })
    }
  })

  // The review's finding: a canceled subscriber stayed `subscribed`, so it could never be offered a new price
  it('an ended subscriber can be offered again, stays subscribed (its countdown runs), and can be sent the link', () => {
    for (const status of SUBSCRIPTION_STATUSES.filter((s) => !isOpenStatus(s))) {
      const v = verdicts(ctx('subscribed', status))
      expect(v).toMatchObject({ offer: 'subscribed', remove_offer: 'subscribed', comp: 'comped', demo: 'demo', send_link: 'subscribed', cancel: 'refused:no_subscription' })
      expect(canSubscribe(ctx('subscribed', status))).toBe(true)
    }
  })

  it('offering moves demo and comped to offered; removing the offer moves offered back to demo', () => {
    expect(verdicts(ctx('demo', null, false))).toEqual({ offer: 'offered', remove_offer: 'refused:no_offer', comp: 'comped', demo: 'refused:already_demo', send_link: 'refused:no_offer', cancel: 'refused:no_subscription' })
    expect(verdicts(ctx('comped', null, false))).toMatchObject({ offer: 'offered', demo: 'demo', send_link: 'refused:no_offer' })
    expect(verdicts(ctx('offered', null))).toMatchObject({ offer: 'offered', remove_offer: 'demo', comp: 'comped', demo: 'demo', send_link: 'offered' })
  })

  // The review's finding: Back to demo kept the offer, and the owner could still pay it
  it('comped and demo owe nothing: they drop the offer and the countdown, so nothing is left to subscribe to', () => {
    for (const move of ['comp', 'demo'] as const) expect(OPERATOR_MOVES[move]).toMatchObject({ offer: 'remove', clearsLapse: true })
    expect(canSubscribe(ctx('demo', null))).toBe(false)
    expect(canSubscribe(ctx('comped', null))).toBe(false)
  })

  it('subscribing needs an offer, a state that pays, and no open subscription', () => {
    expect(canSubscribe(ctx('offered', null))).toBe(true)
    expect(canSubscribe(ctx('offered', null, false))).toBe(false)
    expect(canSubscribe(ctx('offered', 'active'))).toBe(false)
    expect(canSubscribe(ctx('subscribed', 'past_due'))).toBe(false)
    expect(canSubscribe(ctx('offered', 'incomplete_expired'))).toBe(true)
  })

  it('every state × move × status is decided, and every allowed move agrees with the owner’s Subscribe on the link', () => {
    for (const state of BILLING_STATES)
      for (const status of [null, ...SUBSCRIPTION_STATUSES])
        for (const hasOffer of [true, false]) {
          const c = ctx(state, status, hasOffer)
          expect(operatorMovesFor(c).send_link.allowed).toBe(canSubscribe(c))
        }
  })
})

describe('lockRefuses', () => {
  const locked = { locked: true, via: 'member' as const }
  it('refuses every write of a locked business except the Plan feature and refunds', async () => {
    const { lockRefuses } = await import('./lock')
    expect(lockRefuses('catalog:write', locked)).toBe(true)
    expect(lockRefuses({ feature: 'manageBookings' }, locked)).toBe(true)
    expect(lockRefuses({ feature: 'payments' }, locked)).toBe(true)
    expect(lockRefuses({ feature: 'plan' }, locked)).toBe(false)
    expect(lockRefuses({ permission: 'payments:manage', whileLocked: true }, locked)).toBe(false)
  })
  it('refuses nothing for a business that is not locked, and never an operator in support mode', async () => {
    const { lockRefuses } = await import('./lock')
    expect(lockRefuses('catalog:write', { locked: false, via: 'member' })).toBe(false)
    expect(lockRefuses('catalog:write', { locked: true, via: 'operator' })).toBe(false)
  })
})

describe('what each subscription status means', () => {
  const sub = (id: string, status: string, createdDaysAgo: number) => ({ id, status, createdAt: new Date(Date.now() - createdDaysAgo * DAY_MS).toISOString() })

  it('starts the lockout clock exactly for the statuses that have a reason to tell the owner', () => {
    for (const status of SUBSCRIPTION_STATUSES) {
      const clock = lapseSince({ status, endedAt: null }, new Date()) !== null
      expect(lapseReasonOf(status) !== null, status).toBe(clock)
    }
    expect(lapseReasonOf('made_up')).toBeNull()
  })

  it('bills or owes while live or lapsing, and counts the same ones as duplicates', () => {
    const billing = SUBSCRIPTION_STATUSES.filter(billsOrOwes)
    expect(billing).toEqual(SUBSCRIPTION_STATUSES.filter((s) => ['live', 'lapsing'].includes(statusEffect(s))))
    expect(billing.sort()).toEqual(['active', 'past_due', 'paused', 'trialing', 'unpaid'])
    const rows = SUBSCRIPTION_STATUSES.map((status, i) => sub(status, status, i))
    const current = currentSubscription(rows)!
    expect(extraBillingSubscriptions(rows).map((r) => r.id).sort()).toEqual(billing.filter((s) => s !== current.id).sort())
  })

  it('tells what a countdown is about: the lapsing one, or the ended one behind an unfinished checkout', () => {
    expect(lapseCause(null, [sub('a', 'past_due', 1)])).toBeNull()
    expect(lapseCause('2026-12-01T00:00:00Z', [sub('a', 'paused', 1)])).toEqual({ reason: 'trial_ended', subscription: expect.objectContaining({ id: 'a' }) })
    expect(lapseCause('2026-12-01T00:00:00Z', [sub('a', 'canceled', 9), sub('b', 'incomplete', 1)])).toEqual({ reason: 'ended', subscription: expect.objectContaining({ id: 'a' }) })
    expect(lapseCause('2026-12-01T00:00:00Z', [])).toEqual({ reason: 'ended', subscription: null })
  })
})

describe('why a lock was lifted', () => {
  const sub = (status: string) => ({ id: `sub_${status}`, status, createdAt: '2026-12-01T00:00:00Z' })
  it('is a payment only while the current subscription is live; anything else owes nothing and is waived', () => {
    const reasons = Object.fromEntries(SUBSCRIPTION_STATUSES.map((s) => [s, unlockCause([sub(s)])]))
    expect(reasons).toEqual({ active: 'paid', trialing: 'paid', past_due: 'waived', unpaid: 'waived', paused: 'waived', incomplete: 'waived', incomplete_expired: 'waived', canceled: 'waived' })
    expect(unlockCause([])).toBe('waived')
  })
})

describe('the date Settings → Plan shows', () => {
  const at = { currentPeriodEnd: '2027-01-20T00:00:00Z', cancelAt: null, endedAt: null }

  it('is one date per status, and never "renews" for a subscription that owes something or never started', () => {
    const kinds = Object.fromEntries(SUBSCRIPTION_STATUSES.map((status) => [status, subscriptionDate({ status, ...at, endedAt: status === 'canceled' ? '2026-12-01T00:00:00Z' : null })?.kind ?? null]))
    expect(kinds).toEqual({ active: 'renews', trialing: 'trial_ends', past_due: null, unpaid: null, paused: null, incomplete: null, incomplete_expired: null, canceled: 'ended' })
  })

  it('says when a subscription set to end ends, instead of renewing', () => {
    expect(subscriptionDate({ status: 'active', ...at, cancelAt: '2027-01-20T00:00:00Z' })).toEqual({ kind: 'ends', at: '2027-01-20T00:00:00Z' })
    expect(subscriptionDate({ status: 'past_due', ...at, cancelAt: '2027-01-20T00:00:00Z' })).toEqual({ kind: 'ends', at: '2027-01-20T00:00:00Z' })
    expect(subscriptionDate({ status: 'canceled', ...at })).toBeNull()
  })
})
