import 'server-only'
import { unstable_cache } from 'next/cache'
import { createAdminClient } from '@/lib/supabase/admin'
import { tags } from '@/lib/cache'
import type { WeeklyHoursRow } from '@/lib/availability/appointments'
import { closureFromRow, upcomingClosures, type Closure } from '@/lib/hours/model'
import { localDateOf } from '@/lib/time'

/** The business's opening hours (schedules without a staff member), cached with its public data. */
export function getBusinessHours(businessId: string): Promise<WeeklyHoursRow[]> {
  return unstable_cache(
    async () => {
      const { data, error } = await createAdminClient()
        .from('schedules')
        .select('weekday, start_time, end_time')
        .eq('business_id', businessId)
        .is('staff_id', null)
        .order('weekday')
        .order('start_time')
      if (error) throw new Error(`hours: ${error.message}`)
      return (data ?? []).map((r) => ({ weekday: r.weekday, start: r.start_time.slice(0, 5), end: r.end_time.slice(0, 5) }))
    },
    ['business-hours', businessId],
    { tags: [tags.business(businessId)], revalidate: 3600 },
  )()
}

/**
 * Whole-business closures that haven't ended, soonest first, as local days in `tz`. The query is
 * cached with the business's public data (an hour at most); the "not ended yet" filter runs on
 * every read so a past closure drops off at midnight.
 */
export async function getUpcomingClosures(businessId: string, tz: string, limit = 3): Promise<Closure[]> {
  const closures = await unstable_cache(
    async () => {
      const { data, error } = await createAdminClient()
        .from('time_off')
        .select('id, starts_at, ends_at, reason')
        .eq('business_id', businessId)
        .is('staff_id', null)
        .gt('ends_at', new Date().toISOString())
        .order('starts_at')
        .limit(20)
      if (error) throw new Error(`closures: ${error.message}`)
      return (data ?? []).map((row) => closureFromRow(row, tz))
    },
    ['business-closures', businessId, tz],
    { tags: [tags.business(businessId)], revalidate: 3600 },
  )()
  return upcomingClosures(closures, localDateOf(new Date(), tz)).slice(0, limit)
}
