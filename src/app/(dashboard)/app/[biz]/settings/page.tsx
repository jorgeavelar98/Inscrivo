import { redirect } from 'next/navigation'
import { getBusinessContext } from '@/lib/auth/access'
import { getBookingOffers } from '@/lib/booking/dashboard'
import { meetsNeed } from '@/lib/booking/offers'

/** Settings has no page of its own yet: open its first tab (Booking only for appointment businesses). */
export default async function SettingsIndex({ params }: PageProps<'/app/[biz]/settings'>) {
  const { biz } = await params
  const { business, db } = await getBusinessContext(biz, '/settings')
  const offers = await getBookingOffers(db, business.id)
  redirect(`/${biz}/settings/${meetsNeed('bookingRules', offers) ? 'booking' : 'team'}`)
}
