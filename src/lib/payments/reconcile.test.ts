import { describe, expect, it } from 'vitest'
import { MAX_BACKOFF_MIN, SESSION_GRACE_MIN, firstReconcileAt, nextReconcileAt } from './reconcile'

const now = new Date('2026-12-14T12:00:00Z')
const plus = (minutes: number) => new Date(now.getTime() + minutes * 60_000)

describe('firstReconcileAt', () => {
  it('looks at a hold soon, and at a pay-later session once it has closed', () => {
    expect(firstReconcileAt({ purpose: 'hold', sessionExpiresAt: plus(30), now })).toEqual(plus(SESSION_GRACE_MIN))
    expect(firstReconcileAt({ purpose: 'later', sessionExpiresAt: plus(60), now })).toEqual(plus(61))
  })
})

describe('nextReconcileAt', () => {
  it('backs off exponentially, up to a cap', () => {
    expect(nextReconcileAt({ attempts: 1, holdExpiresAt: null, now })).toEqual(plus(5))
    expect(nextReconcileAt({ attempts: 2, holdExpiresAt: null, now })).toEqual(plus(10))
    expect(nextReconcileAt({ attempts: 4, holdExpiresAt: null, now })).toEqual(plus(40))
    expect(nextReconcileAt({ attempts: 50, holdExpiresAt: null, now })).toEqual(plus(MAX_BACKOFF_MIN))
  })

  it('comes back when a running hold ends', () => {
    expect(nextReconcileAt({ attempts: 3, holdExpiresAt: plus(7), now })).toEqual(plus(7))
    // A hold already over doesn't pull the next read in
    expect(nextReconcileAt({ attempts: 3, holdExpiresAt: plus(-7), now })).toEqual(plus(20))
  })
})
