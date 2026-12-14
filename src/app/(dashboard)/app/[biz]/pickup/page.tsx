import { notFound } from 'next/navigation'
import { getBusinessContext } from '@/lib/auth/access'
import { getBookingOffers } from '@/lib/booking/dashboard'
import { meetsNeed } from '@/lib/booking/offers'
import { getMessages } from '@/lib/i18n/server'
import { closureFromRow, upcomingClosures } from '@/lib/hours/model'
import { sortWindows, toWallTime } from '@/lib/pickup/model'
import { localDateOf } from '@/lib/time'
import PageHeader from '@/components/ui/PageHeader'
import { PickupEditors } from './PickupEditors'

export async function generateMetadata() {
  const m = await getMessages()
  return { title: m.nav.pickup }
}

/** Pickup times for food preorders: weekly windows with capacity, ordering rules and closed days. */
export default async function PickupPage({ params }: PageProps<'/app/[biz]/pickup'>) {
  const { biz } = await params
  const { business, db, can } = await getBusinessContext(biz, '/pickup')
  if (!can('hours:write') || !business.entitlements.booking || !meetsNeed('preorders', await getBookingOffers(db, business.id))) notFound()
  const tz = business.timezone
  const [windows, timeOff] = await Promise.all([
    db.from('pickup_windows').select('id, weekday, start_time, end_time, capacity').eq('business_id', business.id).eq('is_active', true),
    db
      .from('time_off')
      .select('id, starts_at, ends_at, reason')
      .eq('business_id', business.id)
      .is('staff_id', null)
      .gt('ends_at', new Date().toISOString())
      .order('starts_at'),
  ])
  if (windows.error || timeOff.error) throw new Error(`pickup page: ${(windows.error ?? timeOff.error)?.message}`)
  const m = await getMessages()
  const today = localDateOf(new Date(), tz)
  const settings = business.bookingSettings
  return (
    <>
      <PageHeader title={m.nav.pickup} description={m.pickup.description} />
      <PickupEditors
        businessId={business.id}
        timezone={tz}
        today={today}
        windows={sortWindows(windows.data.map((w) => ({ id: w.id, weekday: w.weekday, start: toWallTime(w.start_time), end: toWallTime(w.end_time), capacity: w.capacity })))}
        rules={{ preorderLeadTimeMin: settings.preorderLeadTimeMin, preorderMaxDaysAhead: settings.preorderMaxDaysAhead }}
        closures={upcomingClosures(timeOff.data.map((row) => closureFromRow(row, tz)), today)}
      />
    </>
  )
}
