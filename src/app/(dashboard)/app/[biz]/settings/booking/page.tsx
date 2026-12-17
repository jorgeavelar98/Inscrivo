import { notFound } from 'next/navigation'
import { getBusinessContext } from '@/lib/auth/access'
import { getBookingOffers } from '@/lib/booking/dashboard'
import { getMessages } from '@/lib/i18n/server'
import { BOOKING_RULE_KEYS, type BookingRules } from '@/lib/booking/settings'
import { cardSetup } from '@/lib/payments/accounts'
import { stripeMode } from '@/lib/payments/stripe'
import { BookingRulesForm } from './BookingRulesForm'

export async function generateMetadata() {
  const m = await getMessages()
  return { title: m.nav.bookingSettings }
}

export default async function BookingRulesPage({ params }: PageProps<'/app/[biz]/settings/booking'>) {
  const { biz } = await params
  const { business, db, can, allows } = await getBusinessContext(biz, '/settings/booking')
  const [allowed, card] = await Promise.all([
    allows('bookingRules'),
    business.entitlements.deposits ? cardSetup(db, business.id, stripeMode()) : Promise.resolve('unavailable' as const),
  ])
  if (!allowed) notFound()
  // Already resolved inside allows('bookingRules') above; getBookingOffers is cache()-wrapped per request
  const offers = await getBookingOffers(db, business.id)
  const settings = business.bookingSettings
  const rules = Object.fromEntries(BOOKING_RULE_KEYS.map((k) => [k, settings[k]])) as BookingRules
  return (
    <BookingRulesForm businessId={business.id} slug={business.slug} initial={rules} businessEmail={business.contact.email} appointments={offers.appointments}
      card={card} canManagePayments={can('payments:manage')} />
  )
}
