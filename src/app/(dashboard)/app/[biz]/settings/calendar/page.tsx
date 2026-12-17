import { getFeatureContext } from '@/lib/auth/access'
import { getBookingOffers } from '@/lib/booking/dashboard'
import { liveFeeds } from '@/lib/calendar/data'
import { calendarStaffFeedsAllowed } from './access'
import { CalendarFeeds } from './CalendarFeeds'

export default async function CalendarSettingsPage({ params }: PageProps<'/app/[biz]/settings/calendar'>) {
  const { biz } = await params
  const { business, db } = await getFeatureContext(biz, '/settings/calendar', 'calendarFeeds')
  const [feeds, offers, { data: staff, error }] = await Promise.all([
    liveFeeds(db, business.id),
    getBookingOffers(db, business.id),
    db.from('staff').select('id, name, sort').eq('business_id', business.id).eq('is_active', true).order('sort').order('name'),
  ])
  if (error) throw new Error(`load staff: ${error.message}`)
  // A food-only or quote-only business keeps any staff feed it already has (none is stranded),
  // but can't offer new ones: see calendarStaffFeedsAllowed.
  const staffFeedsAllowed = calendarStaffFeedsAllowed(offers)
  const liveStaffIds = new Set(feeds.flatMap((f) => (f.staffId ? [f.staffId] : [])))
  const staffRows = (staff ?? []).filter((s) => staffFeedsAllowed || liveStaffIds.has(s.id)).map((s) => ({ id: s.id, name: s.name }))
  return <CalendarFeeds businessId={business.id} feeds={feeds} staff={staffRows} staffFeedsAllowed={staffFeedsAllowed} />
}
