import { describe, expect, it, vi } from 'vitest'
import { getEntitlements } from '@/lib/entitlements'
import { bookingSettingsSchema } from '@/lib/booking/settings'
import type { BusinessBilling } from '@/lib/businesses/model'

// The pure rule only: the cached and fresh readers need a database
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({}) }))
vi.mock('@/lib/cache', () => ({ cachedRead: (fn: unknown) => fn, tags: { business: (id: string) => id } }))
const { acceptanceOf, cardTerms } = await import('./deposit')

const billing = (locked: boolean): BusinessBilling => ({ state: 'subscribed', lapseAt: null, lockedAt: locked ? '2026-12-01T00:00:00Z' : null, lastLockedAt: null, lockoutDays: null, lockTakesSiteDown: null })
const business = (o: { card?: boolean; plan?: string; locked?: boolean; status?: 'active' | 'suspended' } = {}) => ({
  id: 'b1',
  status: o.status ?? ('active' as const),
  grants: getEntitlements(o.plan ?? 'standard', null),
  billing: billing(o.locked ?? false),
  bookingSettings: bookingSettingsSchema.parse({ payments: { card: o.card ?? true } }),
})

describe('cardTerms', () => {
  it('accepts every purpose from a paying business with cards on and an account that charges', () => {
    expect(cardTerms(business(), true)).toEqual({ hold: null, later: null })
    expect(acceptanceOf(cardTerms(business(), true))).toEqual({ hold: true, later: true })
  })

  it('lets a hold finish once the owner switches cards off, and asks nothing new by card', () => {
    expect(cardTerms(business({ card: false }), true)).toEqual({ hold: null, later: 'not_available' })
  })

  it('takes no card money at all from a locked business, a hold included, and says why', () => {
    expect(cardTerms(business({ locked: true }), true)).toEqual({ hold: 'paused', later: 'paused' })
  })

  it('takes none on a plan without deposits, or from a suspended business', () => {
    expect(cardTerms(business({ plan: 'basic' }), true)).toEqual({ hold: 'not_offered', later: 'not_offered' })
    expect(cardTerms(business({ status: 'suspended' }), true)).toEqual({ hold: 'not_found', later: 'not_found' })
  })

  it('tells the business’s own refusal before its account’s, since that is what the customer can ask about', () => {
    expect(cardTerms(business(), false)).toEqual({ hold: 'payments_unavailable', later: 'payments_unavailable' })
    expect(cardTerms(business({ locked: true }), false)).toEqual({ hold: 'paused', later: 'paused' })
  })
})
