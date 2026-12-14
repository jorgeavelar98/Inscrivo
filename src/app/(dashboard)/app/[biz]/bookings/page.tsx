import { notFound } from 'next/navigation'
import { getBusinessContext } from '@/lib/auth/access'
import { getBookingOffers } from '@/lib/booking/dashboard'
import { meetsNeed } from '@/lib/booking/offers'
import { getMessages } from '@/lib/i18n/server'
import { addDays, isLocalDate, localDateOf } from '@/lib/time'
import { LIST_FILTERS, bookingsBetween, calendarSetup, countPendingBookings, listBookings, weekStart, type ListFilter } from '@/lib/booking/dashboard'
import PageHeader from '@/components/ui/PageHeader'
import { BookingsView, type BookingsViewKind } from './BookingsView'

export async function generateMetadata() {
  const m = await getMessages()
  return { title: m.nav.bookings }
}

const VIEWS: BookingsViewKind[] = ['list', 'day', 'week']

export default async function BookingsPage({ params, searchParams }: PageProps<'/app/[biz]/bookings'>) {
  const { biz } = await params
  const sp = await searchParams
  const { business, db, can } = await getBusinessContext(biz, '/bookings')
  if (!can('bookings:read') || !business.entitlements.booking || !meetsNeed('bookings', await getBookingOffers(db, business.id))) notFound()
  const m = await getMessages()

  const view = VIEWS.find((v) => v === sp.view) ?? 'list'
  const today = localDateOf(new Date(), business.timezone)
  const date = typeof sp.date === 'string' && isLocalDate(sp.date) ? sp.date : today
  const pending = await countPendingBookings(db, business.id)
  // With requests waiting, the list opens on them
  const filter: ListFilter = LIST_FILTERS.find((f) => f === sp.filter) ?? (pending ? 'pending' : 'upcoming')
  const from = view === 'week' ? weekStart(date) : date
  const to = view === 'week' ? addDays(from, 6) : date

  const [bookings, setup] = await Promise.all([
    view === 'list' ? listBookings(db, business.id, filter) : bookingsBetween(db, business.id, from, to),
    view === 'list' ? null : calendarSetup(db, business.id),
  ])

  return (
    <>
      <PageHeader title={m.bookings.title} description={m.bookings.description} />
      <BookingsView
        businessId={business.id}
        timezone={business.timezone}
        view={view}
        filter={filter}
        pending={pending}
        today={today}
        date={date}
        from={from}
        to={to}
        bookings={bookings}
        staff={setup?.staff ?? []}
        schedules={setup?.schedules ?? []}
        canManage={can('bookings:manage')}
        canCancel={can('bookings:cancel')}
      />
    </>
  )
}
