'use client'

import { addClosure, removeClosure, saveBusinessHours } from '@/lib/hours/actions'
import type { Closure, WeekHours } from '@/lib/hours/model'
import { useMessages } from '@/lib/i18n/provider'
import { HoursEditor } from '@/components/dashboard/HoursEditor'
import { ClosuresEditor } from '@/components/dashboard/ClosuresEditor'

/** The Hours page's two editors, bound to the business's own opening hours and closures. */
export function BusinessHoursEditors({ businessId, week, timezone, closures, today }: { businessId: string; week: WeekHours; timezone: string; closures: Closure[]; today: string }) {
  const m = useMessages()
  return (
    <div className="space-y-8">
      <HoursEditor initial={week} timezone={timezone} title={m.hours.weeklyTitle} hint={m.hours.weeklyHint}
        save={(w) => saveBusinessHours({ businessId, week: w })} />
      <ClosuresEditor closures={closures} today={today}
        add={(closure) => addClosure({ businessId, closure })} remove={(id) => removeClosure({ businessId, id })} />
    </div>
  )
}
