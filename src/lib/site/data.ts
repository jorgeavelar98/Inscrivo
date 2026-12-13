import 'server-only'
import { unstable_cache } from 'next/cache'
import { createAdminClient } from '@/lib/supabase/admin'
import { tags } from '@/lib/cache'
import type { WeeklyHoursRow } from '@/lib/availability/appointments'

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
