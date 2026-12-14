import { notFound } from 'next/navigation'
import { getBusinessContext } from '@/lib/auth/access'
import { ORDER_FILTERS, countPendingBookings, getBookingOffers, listOrders, ordersForDay, type OrderFilter } from '@/lib/booking/dashboard'
import { meetsNeed } from '@/lib/booking/offers'
import { buildPrepSheet } from '@/lib/booking/prep'
import { getMessages } from '@/lib/i18n/server'
import { isLocalDate, localDateOf } from '@/lib/time'
import PageHeader from '@/components/ui/PageHeader'
import { OrdersView, type OrdersTab } from './OrdersView'

export async function generateMetadata() {
  const m = await getMessages()
  return { title: m.nav.orders }
}

const TABS: OrdersTab[] = ['list', 'prep']

export default async function OrdersPage({ params, searchParams }: PageProps<'/app/[biz]/orders'>) {
  const { biz } = await params
  const sp = await searchParams
  const { business, db, can } = await getBusinessContext(biz, '/orders')
  if (!can('bookings:read') || !business.entitlements.booking || !meetsNeed('orders', await getBookingOffers(db, business.id))) notFound()
  const m = await getMessages()

  const tab = TABS.find((t) => t === sp.tab) ?? 'list'
  const today = localDateOf(new Date(), business.timezone)
  const date = typeof sp.date === 'string' && isLocalDate(sp.date) ? sp.date : today
  const pending = await countPendingBookings(db, business.id, 'preorder')
  // With orders waiting, the list opens on them
  const filter: OrderFilter = ORDER_FILTERS.find((f) => f === sp.filter) ?? (pending ? 'pending' : 'upcoming')
  const orders = tab === 'list' ? await listOrders(db, business.id, filter, date) : await ordersForDay(db, business.id, date)
  const prep = tab === 'prep' ? buildPrepSheet(orders.map((o) => ({ ...o, customerName: o.customer.name }))) : []

  return (
    <>
      <div className="print:hidden">
        <PageHeader title={m.orders.title} description={m.orders.description} />
      </div>
      <OrdersView
        businessId={business.id}
        timezone={business.timezone}
        depositRule={business.bookingSettings.deposit}
        tab={tab}
        filter={filter}
        pending={pending}
        today={today}
        date={date}
        orders={tab === 'list' ? orders : []}
        prep={prep}
        canManage={can('bookings:manage')}
        canCancel={can('bookings:cancel')}
      />
    </>
  )
}
