import { notFound } from 'next/navigation'
import { getBusinessContext } from '@/lib/auth/access'
import { getMessages } from '@/lib/i18n/server'
import { closureFromRow, upcomingClosures, weekFromRows } from '@/lib/hours/model'
import { localDateOf } from '@/lib/time'
import PageHeader from '@/components/ui/PageHeader'
import { HoursEditor } from './HoursEditor'
import { ClosuresEditor } from './ClosuresEditor'

export async function generateMetadata() {
  const m = await getMessages()
  return { title: m.nav.hours }
}

export default async function HoursPage({ params }: PageProps<'/app/[biz]/hours'>) {
  const { biz } = await params
  const { business, db, can } = await getBusinessContext(biz, '/hours')
  if (!can('hours:write')) notFound()
  const tz = business.timezone
  const [schedules, timeOff] = await Promise.all([
    db.from('schedules').select('weekday, start_time, end_time').eq('business_id', business.id).is('staff_id', null),
    db
      .from('time_off')
      .select('id, starts_at, ends_at, reason')
      .eq('business_id', business.id)
      .is('staff_id', null)
      .gt('ends_at', new Date().toISOString())
      .order('starts_at'),
  ])
  if (schedules.error || timeOff.error) throw new Error(`hours page: ${(schedules.error ?? timeOff.error)?.message}`)
  const m = await getMessages()
  const today = localDateOf(new Date(), tz)
  const week = weekFromRows(schedules.data.map((r) => ({ weekday: r.weekday, start: r.start_time, end: r.end_time })))
  const closures = upcomingClosures(timeOff.data.map((row) => closureFromRow(row, tz)), today)
  return (
    <>
      <PageHeader title={m.nav.hours} description={m.hours.description} />
      <div className="space-y-8">
        <HoursEditor businessId={business.id} initial={week} timezone={tz} />
        <ClosuresEditor businessId={business.id} closures={closures} today={today} />
      </div>
    </>
  )
}
