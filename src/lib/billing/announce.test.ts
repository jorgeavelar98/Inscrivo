import { describe, expect, it } from 'vitest'
import { billingEmailsFor, isBillingKind, isOwnerKind, type AnnounceFacts, type AnnounceSubscription } from './announce'
import { lapseSince } from './lapse'
import { SUBSCRIPTION_STATUSES, lapseReasonOf } from './statuses'

const sub = (over: Partial<AnnounceSubscription> = {}): AnnounceSubscription => ({
  id: 'sub_1',
  status: 'active',
  createdAt: '2026-12-01T00:00:00.000Z',
  cancelAt: null,
  latestInvoiceId: 'in_1',
  plan: 'custom',
  ...over,
})

const facts = (over: Partial<AnnounceFacts> = {}): AnnounceFacts => ({
  billing: { state: 'subscribed', lapseAt: null, lockedAt: null, lastLockedAt: null, ...over.billing },
  subscriptions: over.subscriptions ?? [sub()],
})

const kinds = (f: AnnounceFacts) => billingEmailsFor(f).map((r) => r.kind)
const find = (f: AnnounceFacts, kind: string) => billingEmailsFor(f).find((r) => r.kind === kind)

describe('billingEmailsFor', () => {
  it('tells the operator about a subscription that bills, keyed on the subscription itself', () => {
    expect(kinds(facts())).toEqual(['operator_subscribed'])
    expect(find(facts(), 'operator_subscribed')).toEqual({ kind: 'operator_subscribed', occurrence: 'sub_1', params: { subscription: 'sub_1', plan: 'custom' } })
  })

  it('says nothing about a checkout that was never finished', () => {
    expect(kinds(facts({ subscriptions: [sub({ status: 'incomplete' })] }))).toEqual([])
    expect(kinds(facts({ subscriptions: [sub({ status: 'incomplete_expired' })] }))).toEqual([])
  })

  it('asks for the same set every time it is given the same state', () => {
    const f = facts({ billing: { state: 'subscribed', lapseAt: '2026-12-10T00:00:00.000Z', lockedAt: null, lastLockedAt: null }, subscriptions: [sub({ status: 'past_due' })] })
    expect(billingEmailsFor(f)).toEqual(billingEmailsFor(f))
    expect(kinds(f)).toEqual(['operator_subscribed', 'billing_lapsing', 'operator_lapsing'])
  })

  describe('a lockout countdown', () => {
    const LAPSE = '2026-12-10T00:00:00.000Z'
    const counting = (over: Partial<AnnounceSubscription> = {}, more: AnnounceSubscription[] = []) =>
      facts({ billing: { state: 'subscribed', lapseAt: LAPSE, lockedAt: null, lastLockedAt: null }, subscriptions: [sub({ status: 'past_due', ...over }), ...more] })

    // The rule the review found broken: every status that starts the clock (apply_billing, through
    // lapseSince) must warn the owner and tell the operator, worded by why it runs. A status added
    // to the table without a reason fails here, not in an owner's inbox.
    it('warns the owner and tells the operator for every status that starts the clock, and for no other', () => {
      for (const status of SUBSCRIPTION_STATUSES) {
        const clock = lapseSince({ status, endedAt: null }, new Date(LAPSE)) !== null
        const f = facts({ billing: { state: 'subscribed', lapseAt: clock ? LAPSE : null, lockedAt: null, lastLockedAt: null }, subscriptions: [sub({ status })] })
        const owner = find(f, 'billing_lapsing')
        const operator = find(f, 'operator_lapsing')
        if (!clock) {
          expect(owner, status).toBeUndefined()
          expect(operator, status).toBeUndefined()
          continue
        }
        expect(lapseReasonOf(status), status).not.toBeNull()
        expect(owner?.params?.reason, status).toBe(lapseReasonOf(status))
        expect(operator?.occurrence, status).toBe(owner?.occurrence)
      }
    })

    it('says why: a failed payment, a trial that ended without a card, an ended subscription', () => {
      expect(find(counting(), 'billing_lapsing')?.params).toEqual({ reason: 'payment_failed', subscription: 'sub_1', status: 'past_due' })
      expect(find(counting({ status: 'unpaid' }), 'billing_lapsing')?.params?.reason).toBe('payment_failed')
      expect(find(counting({ status: 'paused' }), 'billing_lapsing')?.params?.reason).toBe('trial_ended')
      expect(find(counting({ status: 'canceled' }), 'billing_lapsing')?.params?.reason).toBe('ended')
    })

    it('is keyed on the countdown, its reason and the invoice: the same state is one email', () => {
      expect(find(counting(), 'billing_lapsing')?.occurrence).toBe(`${LAPSE}:payment_failed:sub_1:in_1`)
      expect(find(counting({ latestInvoiceId: null }), 'billing_lapsing')?.occurrence).toBe(`${LAPSE}:payment_failed:sub_1:none`)
    })

    it('is a new email for the next invoice that fails, a new reason, or a new countdown', () => {
      const first = find(counting(), 'billing_lapsing')?.occurrence
      expect(find(counting({ latestInvoiceId: 'in_2' }), 'billing_lapsing')?.occurrence).not.toBe(first)
      // Failing, then canceled: the same countdown goes on, and the owner hears it ended
      expect(find(counting({ status: 'canceled' }), 'billing_lapsing')?.occurrence).not.toBe(first)
      // A trial paused again after being live in between: a new countdown, though nothing else changed
      const paused = (lapseAt: string) => find(facts({ billing: { state: 'subscribed', lapseAt, lockedAt: null, lastLockedAt: null }, subscriptions: [sub({ status: 'paused' })] }), 'billing_lapsing')?.occurrence
      expect(paused('2027-01-01T00:00:00.000Z')).not.toBe(paused(LAPSE))
    })

    it('tells the ended subscription behind an unfinished checkout, and an ended one when none is left', () => {
      const behind = counting({ status: 'canceled' }, [sub({ id: 'sub_2', status: 'incomplete', createdAt: '2026-12-12T00:00:00.000Z' })])
      expect(find(behind, 'billing_lapsing')?.params).toEqual({ reason: 'ended', subscription: 'sub_1', status: 'canceled' })
      const none = facts({ billing: { state: 'subscribed', lapseAt: LAPSE, lockedAt: null, lastLockedAt: null }, subscriptions: [] })
      expect(find(none, 'billing_lapsing')).toEqual({ kind: 'billing_lapsing', occurrence: `${LAPSE}:ended:none:none`, params: { reason: 'ended', subscription: null, status: null } })
    })

    it('asks for nothing about a countdown once none runs', () => {
      expect(kinds(facts({ subscriptions: [sub({ status: 'past_due' })] }))).not.toContain('billing_lapsing')
    })
  })

  describe('the lock', () => {
    const locked = { state: 'subscribed' as const, lapseAt: '2026-12-01T00:00:00.000Z', lockedAt: '2026-12-15T09:00:00.000Z', lastLockedAt: null }

    it('is keyed on the lock itself, so a later lock is a later email', () => {
      expect(find(facts({ billing: locked, subscriptions: [] }), 'billing_locked')?.occurrence).toBe('2026-12-15T09:00:00.000Z')
      expect(find(facts({ billing: { ...locked, lockedAt: '2027-01-02T09:00:00.000Z' }, subscriptions: [] }), 'billing_locked')?.occurrence).toBe('2027-01-02T09:00:00.000Z')
    })

    it('becomes the unlock of the lock it lifted once the lock is gone, saying why it was lifted', () => {
      const lifted = { state: 'subscribed' as const, lapseAt: null, lockedAt: null, lastLockedAt: '2026-12-15T09:00:00.000Z' }
      const paid = facts({ billing: lifted, subscriptions: [sub({ status: 'active' })] })
      expect(kinds(paid)).toEqual(['operator_subscribed', 'billing_unlocked'])
      expect(find(paid, 'billing_unlocked')).toMatchObject({ occurrence: '2026-12-15T09:00:00.000Z:paid', params: { reason: 'paid' } })
      // The operator comped it or put it back to demo: nothing was paid, and the email doesn't say so
      const waived = facts({ billing: { ...lifted, state: 'comped' }, subscriptions: [sub({ status: 'canceled' })] })
      expect(find(waived, 'billing_unlocked')).toMatchObject({ occurrence: '2026-12-15T09:00:00.000Z:waived', params: { reason: 'waived' } })
    })

    it('is never both at once, and a business that was never locked hears neither', () => {
      const both = facts({ billing: { ...locked, lastLockedAt: '2026-11-01T00:00:00.000Z' }, subscriptions: [] })
      expect(kinds(both).filter((k) => k.endsWith('locked'))).toEqual(['billing_locked'])
      expect(kinds(facts({ billing: { state: 'demo', lapseAt: null, lockedAt: null, lastLockedAt: null }, subscriptions: [] }))).toEqual([])
    })
  })

  describe('an ending or ended subscription', () => {
    it('is keyed on the date it is set to end, so a changed date is a new email', () => {
      const ending = (cancelAt: string) => facts({ subscriptions: [sub({ cancelAt })] })
      expect(find(ending('2027-01-01T00:00:00.000Z'), 'billing_ending')).toEqual({
        kind: 'billing_ending',
        occurrence: 'sub_1:2027-01-01T00:00:00.000Z',
        params: { subscription: 'sub_1', endsAt: '2027-01-01T00:00:00.000Z' },
      })
      expect(find(ending('2027-02-01T00:00:00.000Z'), 'billing_ending')?.occurrence).toBe('sub_1:2027-02-01T00:00:00.000Z')
    })

    it('stops announcing a date once it has ended (the countdown says so instead)', () => {
      const ended = facts({ billing: { state: 'subscribed', lapseAt: '2027-01-01T00:00:00.000Z', lockedAt: null, lastLockedAt: null }, subscriptions: [sub({ status: 'canceled', cancelAt: '2027-01-01T00:00:00.000Z' })] })
      expect(kinds(ended)).toEqual(['billing_lapsing', 'operator_lapsing'])
      expect(find(ended, 'billing_lapsing')?.params?.reason).toBe('ended')
    })
  })

  describe('more than one subscription', () => {
    const second = sub({ id: 'sub_2', createdAt: '2026-12-05T00:00:00.000Z' })

    it('tells the operator, naming the one on file and the extras', () => {
      const two = facts({ subscriptions: [sub(), second] })
      // The oldest keeps its place, so the second is the extra
      expect(find(two, 'operator_duplicate')).toEqual({
        kind: 'operator_duplicate',
        occurrence: 'sub_1:sub_2',
        params: { current: 'sub_1', duplicates: ['sub_2'] },
      })
    })

    it('tells it once per subscription that it bills, and not at all once the extra ends', () => {
      expect(kinds(facts({ subscriptions: [sub(), second] })).filter((k) => k === 'operator_subscribed')).toHaveLength(2)
      expect(kinds(facts({ subscriptions: [sub(), sub({ id: 'sub_2', status: 'canceled' })] }))).not.toContain('operator_duplicate')
    })
  })

  it('never asks for the offer email: only an operator sending the link does', () => {
    for (const f of [facts(), facts({ billing: { state: 'offered', lapseAt: null, lockedAt: null, lastLockedAt: null }, subscriptions: [] })]) {
      expect(kinds(f)).not.toContain('billing_offer')
    }
  })
})

describe('who an email goes to', () => {
  it('sorts every kind into the owner’s or the operators’ inbox', () => {
    expect(isOwnerKind('billing_locked')).toBe(true)
    expect(isOwnerKind('operator_duplicate')).toBe(false)
    expect(isBillingKind('operator_duplicate')).toBe(true)
    expect(isBillingKind('customer_placed')).toBe(false)
  })
})
