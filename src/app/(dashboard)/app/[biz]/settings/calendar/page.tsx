import { notFound } from 'next/navigation'
import { getBusinessContext } from '@/lib/auth/access'
import { liveFeeds } from '@/lib/calendar/data'
import { calendarFeedsAllowed } from './access'
import { CalendarFeeds } from './CalendarFeeds'

export default async function CalendarSettingsPage({ params }: PageProps<'/app/[biz]/settings/calendar'>) {
  const { biz } = await params
  const { business, db, can } = await getBusinessContext(biz, '/settings/calendar')
  if (!calendarFeedsAllowed(business, can)) notFound()
  const [feeds, { data: staff, error }] = await Promise.all([
    liveFeeds(db, business.id),
    db.from('staff').select('id, name, sort').eq('business_id', business.id).eq('is_active', true).order('sort').order('name'),
  ])
  if (error) throw new Error(`load staff: ${error.message}`)
  return <CalendarFeeds businessId={business.id} feeds={feeds} staff={(staff ?? []).map((s) => ({ id: s.id, name: s.name }))} />
}
