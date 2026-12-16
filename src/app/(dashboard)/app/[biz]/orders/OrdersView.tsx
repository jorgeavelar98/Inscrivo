'use client'

import { useMemo, useState } from 'react'
import { hasPermission, type Permission, type Role } from '@/lib/rbac'
import { useTranslation } from '@/lib/i18n/provider'
import { fmt } from '@/lib/i18n/locale'
import { formatMoney } from '@/lib/money'
import { addDays, formatDay, formatInZone, formatTime, type LocalDate } from '@/lib/time'
import { statusTone } from '@/lib/booking/manage'
import type { DashboardBooking, OrderFilter } from '@/lib/booking/dashboard'
import type { PrepWindow } from '@/lib/booking/prep'
import type { DepositRule } from '@/lib/booking/settings'
import { Badge } from '@/components/ui/Badge'
import { PaymentBadge } from '../bookings/CardDeposit'
import { Card } from '@/components/ui/Card'
import { EmptyState } from '@/components/ui/EmptyState'
import { IconButton } from '@/components/ui/IconButton'
import { SegmentedControl } from '@/components/ui/SegmentedControl'
import { Tabs } from '@/components/ui/Tabs'
import { NavigationScope, NavLink, PendingContent } from '@/components/ui/navigation'
import { ListSkeleton } from '@/components/ui/PageSkeleton'
import { useSearchState } from '@/components/ui/useSearchState'
import { Button, buttonClasses } from '@/components/ui/Button'
import { cx } from '@/components/ui/cx'
import { OrderDetail } from './OrderDetail'

export type OrdersTab = 'list' | 'prep'

type OrdersViewProps = {
  businessId: string
  timezone: string
  depositRule: DepositRule
  tab: OrdersTab
  filter: OrderFilter
  pending: number
  today: LocalDate
  date: LocalDate
  orders: DashboardBooking[]
  prep: PrepWindow[]
  /** The member's role: what they may do is hasPermission for it */
  role: Role
}

const FILTERS = ['pending', 'upcoming', 'day', 'past', 'canceled'] as const

/** The list keeps its filter; a date only applies to one pickup day (the Day filter, the prep sheet) */
const ordersKeys = (next: { tab: string; filter: string }) => [
  'tab' as const,
  ...(next.tab === 'list' ? (['filter'] as const) : []),
  ...(next.tab === 'prep' || next.filter === 'day' ? (['date'] as const) : []),
]

/**
 * Orders → the list (by filter, or one pickup day) and the day's prep sheet. Tabs, filters and
 * dates switch at once; the orders below show a skeleton until the server sends them.
 */
export function OrdersView(props: OrdersViewProps) {
  return (
    <NavigationScope>
      <Orders {...props} />
    </NavigationScope>
  )
}

function Orders(props: OrdersViewProps) {
  // What this member may do, from their role (the server checks again)
  const can = useMemo(() => (p: Permission) => hasPermission(props.role, p), [props.role])
  const { m, locale } = useTranslation()
  const o = m.orders
  const [openId, setOpenId] = useState<string | null>(null)
  const open = props.orders.find((x) => x.id === openId) ?? null
  // The controls follow a tapped value at once; the content below follows the server (props)
  const { state, set, hrefFor } = useSearchState({ tab: props.tab, filter: props.filter, date: props.date }, ordersKeys)
  const byDay = state.tab === 'prep' || state.filter === 'day'

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <SegmentedControl
          label={o.title}
          value={state.tab as OrdersTab}
          onChange={(tab) => set({ tab })}
          options={(['list', 'prep'] as const).map((v) => ({ value: v, label: o.tabs[v] }))}
        />
        {state.tab === 'list' && (
          <Tabs
            variant="chips"
            label={o.title}
            value={state.filter as OrderFilter}
            hrefFor={(filter) => hrefFor({ filter })}
            items={FILTERS.map((f) => ({ value: f, label: o.filters[f], ...(f === 'pending' && props.pending > 0 ? { count: props.pending, countTone: 'warning' as const } : {}) }))}
          />
        )}
      </div>

      {byDay && (
        <div className="flex flex-wrap items-center gap-2 print:hidden">
          <NavLink href={hrefFor({ date: props.today })} className={buttonClasses({ variant: 'secondary', size: 'sm' })}>{m.bookings.today}</NavLink>
          <IconButton label={m.bookings.previous} icon="chevronLeft" onClick={() => set({ date: addDays(state.date as LocalDate, -1) })} />
          <IconButton label={m.bookings.next} icon="chevronRight" onClick={() => set({ date: addDays(state.date as LocalDate, 1) })} />
          <input
            type="date"
            aria-label={o.prepDay}
            value={state.date}
            onChange={(e) => e.target.value && set({ date: e.target.value })}
            className="rounded-lg border border-border bg-white px-2.5 py-1.5 text-sm font-semibold text-primary"
          />
          {props.tab === 'prep' && props.prep.length > 0 && (
            <Button size="sm" variant="secondary" className="ml-auto" onClick={() => window.print()}>{o.print}</Button>
          )}
        </div>
      )}

      <PendingContent fallback={<ListSkeleton />}>
        {props.tab === 'list' ? (
          <OrderList orders={props.orders} timezone={props.timezone} onOpen={setOpenId} />
        ) : (
          <PrepSheet windows={props.prep} date={props.date} timezone={props.timezone} locale={locale} />
        )}
      </PendingContent>

      {open && (
        <OrderDetail
          key={open.id}
          order={open}
          businessId={props.businessId}
          timezone={props.timezone}
          depositRule={props.depositRule}
          can={can}
          onClose={() => setOpenId(null)}
        />
      )}
      <span className="sr-only">{fmt(o.pendingCount, { n: props.pending })}</span>
    </div>
  )
}

function OrderList({ orders, timezone, onOpen }: { orders: DashboardBooking[]; timezone: string; onOpen: (id: string) => void }) {
  const { m, locale } = useTranslation()
  const o = m.orders
  const b = m.bookings
  if (!orders.length) return <EmptyState icon="bag" title={o.emptyTitle} description={o.emptyBody} />
  return (
    <Card className="divide-y divide-border overflow-hidden">
      {orders.map((x) => {
        const units = x.lines.reduce((n, l) => n + l.quantity, 0)
        return (
          <button key={x.id} type="button" onClick={() => onOpen(x.id)} className="flex w-full flex-wrap items-center gap-x-4 gap-y-1 px-5 py-4 text-left transition-colors hover:bg-neutral-soft/60 focus-visible:bg-neutral-soft focus-visible:outline-none">
            <span className="w-40 shrink-0">
              <span className="block text-sm font-semibold text-primary">{formatInZone(x.startsAt, timezone, locale, { weekday: 'short', month: 'short', day: 'numeric' })}</span>
              <span className="block text-sm text-muted">{formatTime(x.startsAt, timezone, locale)} – {formatTime(x.endsAt, timezone, locale)}</span>
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate font-semibold text-primary">{x.customer.name}</span>
              <span className="block truncate text-sm text-muted">
                {x.lines.length === 1 ? `${x.lines[0].quantity} × ${[x.lines[0].name, ...x.lines[0].options].join(' · ')}` : `${fmt(o.itemsCount, { n: units })} · ${x.lines.map((l) => l.name).join(', ')}`}
              </span>
            </span>
            <span className="flex items-center gap-3">
              {x.isEstimate && <Badge tone="warning">{o.estimate}</Badge>}
              {!x.isEstimate && x.payment.depositStatus === 'awaiting' && x.payment.depositCents > 0 && <Badge tone="warning">{b.deposit}: {b.depositStatus.awaiting}</Badge>}
              <PaymentBadge booking={x} />
              <Badge tone={statusTone(x.status)}>{m.book.status[x.status]}</Badge>
              <span className="w-20 text-right text-sm font-semibold text-primary">{x.isEstimate && x.totalCents === 0 ? '—' : formatMoney(x.totalCents, locale)}</span>
            </span>
          </button>
        )
      })}
    </Card>
  )
}

/** What to make for one pickup day: per window, each item and its options with the total quantity. */
function PrepSheet({ windows, date, timezone, locale }: { windows: PrepWindow[]; date: LocalDate; timezone: string; locale: string }) {
  const { m } = useTranslation()
  const o = m.orders
  return (
    <div className="space-y-5">
      <h2 className="hidden text-xl font-bold print:block">{o.tabs.prep} · {formatDay(date, locale)}</h2>
      {!windows.length && <EmptyState icon="bag" title={o.prepEmpty} />}
      {windows.map((w) => (
        <Card key={`${w.startsAt}-${w.endsAt}`} className="overflow-hidden print:break-inside-avoid print:shadow-none">
          <div className="flex items-baseline justify-between gap-3 border-b border-border px-5 py-3">
            <h3 className="font-semibold text-primary">
              {w.startsAt && w.endsAt ? `${formatTime(w.startsAt, timezone, locale)} – ${formatTime(w.endsAt, timezone, locale)}` : o.prepNoTime}
            </h3>
            <span className="text-sm text-muted">{w.orders === 1 ? o.prepOrdersOne : fmt(o.prepOrders, { n: w.orders })}</span>
          </div>
          <table className="w-full text-sm">
            <thead className="text-left text-xs uppercase tracking-wider text-muted">
              <tr>
                <th className="w-16 px-5 py-2 font-semibold">{o.quantity}</th>
                <th className="px-2 py-2 font-semibold">{o.item}</th>
                <th className="px-5 py-2 font-semibold">{o.forOrders}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {w.rows.map((r) => (
                <tr key={`${r.itemId ?? r.name}-${r.options.join('|')}`} className="align-top">
                  <td className="px-5 py-2.5 text-lg font-bold text-primary">{r.quantity}</td>
                  <td className="px-2 py-2.5">
                    <span className="block font-semibold text-primary">{r.name}</span>
                    {r.options.length > 0 && <span className="block text-muted">{r.options.join(', ')}</span>}
                    {r.notes.map((n, i) => (
                      <span key={i} className="block italic text-muted">{n.reference}: “{n.text}”</span>
                    ))}
                  </td>
                  <td className={cx('px-5 py-2.5 font-mono text-xs tracking-wider text-muted')}>{r.references.join(' ')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      ))}
    </div>
  )
}
