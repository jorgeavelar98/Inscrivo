'use client'

import { useMemo, useState } from 'react'
import { hasPermission, type Permission, type Role } from '@/lib/rbac'
import { useTranslation } from '@/lib/i18n/provider'
import { fmt } from '@/lib/i18n/locale'
import { formatMoney } from '@/lib/money'
import { addDays, eachDate, formatDay, formatInZone, formatTime, weekdayOf, type LocalDate } from '@/lib/time'
import { assignLanes, minutesInDay, visibleHours } from '@/lib/booking/calendar'
import { statusTone } from '@/lib/booking/manage'
import type { DashboardBooking, ListFilter } from '@/lib/booking/dashboard'
import { Badge } from '@/components/ui/Badge'
import { PaymentBadge } from './CardDeposit'
import { Card } from '@/components/ui/Card'
import { EmptyState } from '@/components/ui/EmptyState'
import { IconButton } from '@/components/ui/IconButton'
import { SegmentedControl } from '@/components/ui/SegmentedControl'
import { Tabs } from '@/components/ui/Tabs'
import { NavigationScope, NavLink, PendingContent } from '@/components/ui/navigation'
import { ListSkeleton } from '@/components/ui/PageSkeleton'
import { useSearchState } from '@/components/ui/useSearchState'
import { buttonClasses } from '@/components/ui/Button'
import { cx } from '@/components/ui/cx'
import { BookingDetail } from './BookingDetail'

export type BookingsViewKind = 'list' | 'day' | 'week'

interface StaffInfo {
  id: string
  name: string
  color: string
  isActive: boolean
}
interface ScheduleInfo {
  staffId: string | null
  weekday: number
  start: string
  end: string
}

type BookingsViewProps = {
  businessId: string
  timezone: string
  view: BookingsViewKind
  filter: ListFilter
  pending: number
  today: LocalDate
  date: LocalDate
  from: LocalDate
  to: LocalDate
  bookings: DashboardBooking[]
  staff: StaffInfo[]
  schedules: ScheduleInfo[]
  /** The member's role: what they may do is hasPermission for it */
  role: Role
}

const FILTERS = ['upcoming', 'pending', 'past', 'canceled'] as const

/** The list keeps its filter, the calendars their date; each falls back to its default otherwise */
const bookingsKeys = (next: { view: string }) => (next.view === 'list' ? (['view', 'filter'] as const) : (['view', 'date'] as const))

/**
 * Bookings → list (by filter), day (a column per staff member) or week (a column per day). Views,
 * filters and dates switch at once; the bookings below show a skeleton until the server sends them.
 */
export function BookingsView(props: BookingsViewProps) {
  return (
    <NavigationScope>
      <Bookings {...props} />
    </NavigationScope>
  )
}

function Bookings(props: BookingsViewProps) {
  // What this member may do, from their role (the server checks again)
  const can = useMemo(() => (p: Permission) => hasPermission(props.role, p), [props.role])
  const { m, locale } = useTranslation()
  const b = m.bookings
  const [openId, setOpenId] = useState<string | null>(null)
  const open = props.bookings.find((x) => x.id === openId) ?? null
  // The controls follow a tapped value at once; the content below follows the server (props)
  const { state, set, hrefFor } = useSearchState({ view: props.view, filter: props.filter, date: props.date }, bookingsKeys)
  const step = state.view === 'week' ? 7 : 1

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SegmentedControl
          label={b.title}
          value={state.view as BookingsViewKind}
          onChange={(view) => set({ view })}
          options={(['list', 'day', 'week'] as const).map((v) => ({ value: v, label: b.views[v] }))}
        />
        {state.view === 'list' ? (
          <Tabs
            variant="chips"
            label={b.title}
            value={state.filter as ListFilter}
            hrefFor={(filter) => hrefFor({ filter })}
            items={FILTERS.map((f) => ({ value: f, label: b.filters[f], ...(f === 'pending' && props.pending > 0 ? { count: props.pending, countTone: 'warning' as const } : {}) }))}
          />
        ) : (
          <div className="flex items-center gap-2">
            <NavLink href={hrefFor({ date: props.today })} className={buttonClasses({ variant: 'secondary', size: 'sm' })}>{b.today}</NavLink>
            <IconButton label={b.previous} icon="chevronLeft" onClick={() => set({ date: addDays(state.date as LocalDate, -step) })} />
            <IconButton label={b.next} icon="chevronRight" onClick={() => set({ date: addDays(state.date as LocalDate, step) })} />
            <span className="ml-1 text-sm font-semibold text-primary">
              {props.from === props.to ? formatDay(props.from, locale) : `${formatDay(props.from, locale)} – ${formatDay(props.to, locale)}`}
            </span>
          </div>
        )}
      </div>

      <PendingContent fallback={<ListSkeleton />}>
        {props.view === 'list' && <BookingList bookings={props.bookings} timezone={props.timezone} onOpen={setOpenId} />}
        {props.view === 'day' && (
          <DayCalendar date={props.date} timezone={props.timezone} bookings={props.bookings} staff={props.staff} schedules={props.schedules} onOpen={setOpenId} />
        )}
        {props.view === 'week' && (
          <WeekCalendar from={props.from} to={props.to} today={props.today} timezone={props.timezone} bookings={props.bookings} schedules={props.schedules} onOpen={setOpenId} />
        )}
      </PendingContent>

      {open && (
        <BookingDetail
          key={open.id}
          booking={open}
          businessId={props.businessId}
          timezone={props.timezone}
          can={can}
          onClose={() => setOpenId(null)}
        />
      )}
      <span className="sr-only">{fmt(b.pendingCount, { n: props.pending })}</span>
    </div>
  )
}

function StatusBadge({ booking }: { booking: Pick<DashboardBooking, 'status'> }) {
  const { m } = useTranslation()
  return <Badge tone={statusTone(booking.status)}>{m.book.status[booking.status]}</Badge>
}

function BookingList({ bookings, timezone, onOpen }: { bookings: DashboardBooking[]; timezone: string; onOpen: (id: string) => void }) {
  const { m, locale } = useTranslation()
  const b = m.bookings
  if (!bookings.length) return <EmptyState icon="calendar" title={b.emptyTitle} description={b.emptyBody} />
  return (
    <Card className="divide-y divide-border overflow-hidden">
      {bookings.map((x) => (
        <button key={x.id} type="button" onClick={() => onOpen(x.id)} className="flex w-full flex-wrap items-center gap-x-4 gap-y-1 px-5 py-4 text-left transition-colors hover:bg-neutral-soft/60 focus-visible:bg-neutral-soft focus-visible:outline-none">
          <span className="w-40 shrink-0">
            <span className="block text-sm font-semibold text-primary">{formatInZone(x.startsAt, timezone, locale, { weekday: 'short', month: 'short', day: 'numeric' })}</span>
            <span className="block text-sm text-muted">{formatTime(x.startsAt, timezone, locale)} – {formatTime(x.endsAt, timezone, locale)}</span>
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate font-semibold text-primary">{x.customer.name}</span>
            <span className="block truncate text-sm text-muted">
              {[x.serviceName, ...x.options].join(' · ')}
              {x.staffName && ` · ${x.staffName}`}
            </span>
          </span>
          <span className="flex items-center gap-3">
            {x.payment.depositStatus === 'awaiting' && x.payment.depositCents > 0 && <Badge tone="warning">{b.deposit}: {b.depositStatus.awaiting}</Badge>}
            <PaymentBadge booking={x} />
            <StatusBadge booking={x} />
            <span className="w-16 text-right text-sm font-semibold text-primary">{formatMoney(x.totalCents, locale)}</span>
          </span>
        </button>
      ))}
    </Card>
  )
}

const HOUR_PX = 64

function hoursFor(schedules: ScheduleInfo[], dates: LocalDate[], events: { startMin: number; endMin: number }[]) {
  const weekdays = new Set(dates.map(weekdayOf))
  return visibleHours(schedules.filter((s) => weekdays.has(s.weekday)), events)
}

function HourRail({ from, to }: { from: number; to: number }) {
  const { locale } = useTranslation()
  return (
    <div className="relative w-14 shrink-0" style={{ height: (to - from) * HOUR_PX }}>
      {Array.from({ length: to - from }, (_, i) => (
        <span key={i} className="absolute right-2 -translate-y-2 text-xs text-muted" style={{ top: i * HOUR_PX }}>
          {new Intl.DateTimeFormat(locale, { hour: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(2000, 0, 1, from + i)))}
        </span>
      ))}
    </div>
  )
}

function GridLines({ from, to }: { from: number; to: number }) {
  return (
    <>
      {Array.from({ length: to - from }, (_, i) => (
        <span key={i} aria-hidden="true" className="absolute inset-x-0 border-t border-border/70" style={{ top: i * HOUR_PX }} />
      ))}
    </>
  )
}

function EventBlock({ booking, top, height, left = 0, width = 1, timezone, onOpen, showStaff }: {
  booking: DashboardBooking
  top: number
  height: number
  left?: number
  width?: number
  timezone: string
  onOpen: (id: string) => void
  showStaff?: boolean
}) {
  const { locale } = useTranslation()
  const muted = booking.status === 'completed' || booking.status === 'no_show'
  return (
    <button
      type="button"
      onClick={() => onOpen(booking.id)}
      className={cx(
        'absolute overflow-hidden rounded-lg border-l-4 bg-white px-2 py-1 text-left text-xs shadow-sm ring-1 ring-border transition hover:z-10 hover:shadow-md focus-visible:z-10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent',
        booking.status === 'pending' && 'bg-warning-soft',
        muted && 'opacity-60',
      )}
      style={{ top, height: Math.max(height, 24), left: `calc(${left * 100}% + 2px)`, width: `calc(${width * 100}% - 4px)`, borderLeftColor: booking.staffColor ?? '#94a3b8' }}
    >
      <span className="block truncate font-semibold text-primary">{formatTime(booking.startsAt, timezone, locale)} · {booking.customer.name}</span>
      <span className="block truncate text-muted">{booking.serviceName}{showStaff && booking.staffName ? ` · ${booking.staffName}` : ''}</span>
    </button>
  )
}

function DayCalendar({ date, timezone, bookings, staff, schedules, onOpen }: {
  date: LocalDate
  timezone: string
  bookings: DashboardBooking[]
  staff: StaffInfo[]
  schedules: ScheduleInfo[]
  onOpen: (id: string) => void
}) {
  const { m } = useTranslation()
  const events = useMemo(() => bookings.map((x) => ({ booking: x, startMin: minutesInDay(x.startsAt, timezone, date), endMin: minutesInDay(x.endsAt, timezone, date) })), [bookings, timezone, date])
  const { from, to } = hoursFor(schedules, [date], events)
  // Active staff, plus anyone inactive who still has a booking that day
  const columns = staff.filter((s) => s.isActive || bookings.some((x) => x.staffId === s.id))
  const unassigned = events.filter((e) => !columns.some((c) => c.id === e.booking.staffId))
  const cols = [...columns.map((c) => ({ id: c.id, name: c.name, color: c.color })), ...(unassigned.length ? [{ id: '', name: m.bookings.unassigned, color: '#94a3b8' }] : [])]

  return (
    <Card className="overflow-x-auto p-4">
      <div className="flex min-w-fit">
        <div className="w-14 shrink-0" />
        {cols.map((c) => (
          <div key={c.id || 'none'} className="flex min-w-44 flex-1 items-center gap-2 px-2 pb-3 text-sm font-semibold text-primary">
            <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: c.color }} />
            {c.name}
          </div>
        ))}
      </div>
      <div className="flex min-w-fit">
        <HourRail from={from} to={to} />
        {cols.map((c) => (
          <div key={c.id || 'none'} className="relative min-w-44 flex-1 border-l border-border/70" style={{ height: (to - from) * HOUR_PX }}>
            <GridLines from={from} to={to} />
            {events
              .filter((e) => (c.id ? e.booking.staffId === c.id : unassigned.includes(e)))
              .map((e) => (
                <EventBlock key={e.booking.id} booking={e.booking} timezone={timezone} onOpen={onOpen} top={((e.startMin - from * 60) / 60) * HOUR_PX} height={((e.endMin - e.startMin) / 60) * HOUR_PX} />
              ))}
          </div>
        ))}
      </div>
    </Card>
  )
}

function WeekCalendar({ from, to, today, timezone, bookings, schedules, onOpen }: {
  from: LocalDate
  to: LocalDate
  today: LocalDate
  timezone: string
  bookings: DashboardBooking[]
  schedules: ScheduleInfo[]
  onOpen: (id: string) => void
}) {
  const { locale } = useTranslation()
  const dates = useMemo(() => eachDate(from, to), [from, to])
  const byDay = useMemo(
    () => new Map(dates.map((d) => [d, assignLanes(bookings.filter((x) => x.localDate === d).map((x) => ({ booking: x, startMin: minutesInDay(x.startsAt, timezone, d), endMin: minutesInDay(x.endsAt, timezone, d) })))])),
    [bookings, timezone, dates],
  )
  const { from: h0, to: h1 } = hoursFor(schedules, dates, [...byDay.values()].flat())
  return (
    <Card className="overflow-x-auto p-4">
      <div className="flex min-w-fit">
        <div className="w-14 shrink-0" />
        {dates.map((d) => (
          <div key={d} className={cx('min-w-24 flex-1 px-2 pb-3 text-center text-sm font-semibold', d === today ? 'text-accent' : 'text-primary')}>
            {formatDay(d, locale)}
          </div>
        ))}
      </div>
      <div className="flex min-w-fit">
        <HourRail from={h0} to={h1} />
        {dates.map((d) => (
          <div key={d} className={cx('relative min-w-24 flex-1 border-l border-border/70', d === today && 'bg-accent/5')} style={{ height: (h1 - h0) * HOUR_PX }}>
            <GridLines from={h0} to={h1} />
            {(byDay.get(d) ?? []).map((e) => (
              <EventBlock
                key={e.booking.id}
                booking={e.booking}
                timezone={timezone}
                onOpen={onOpen}
                showStaff
                top={((e.startMin - h0 * 60) / 60) * HOUR_PX}
                height={((e.endMin - e.startMin) / 60) * HOUR_PX}
                left={e.lane / e.lanes}
                width={1 / e.lanes}
              />
            ))}
          </div>
        ))}
      </div>
    </Card>
  )
}

