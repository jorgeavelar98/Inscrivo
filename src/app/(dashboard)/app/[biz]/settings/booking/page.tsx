import { notFound } from 'next/navigation'
import { getBusinessContext } from '@/lib/auth/access'
import { getMessages } from '@/lib/i18n/server'
import { BOOKING_RULE_KEYS, type BookingRules } from '@/lib/booking/settings'
import { BookingRulesForm } from './BookingRulesForm'

export async function generateMetadata() {
  const m = await getMessages()
  return { title: m.nav.bookingSettings }
}

export default async function BookingRulesPage({ params }: PageProps<'/app/[biz]/settings/booking'>) {
  const { biz } = await params
  const { business, can } = await getBusinessContext(biz, '/settings/booking')
  if (!can('settings:write')) notFound()
  const settings = business.bookingSettings
  const rules = Object.fromEntries(BOOKING_RULE_KEYS.map((k) => [k, settings[k]])) as BookingRules
  return <BookingRulesForm businessId={business.id} initial={rules} businessEmail={business.contact.email} />
}
