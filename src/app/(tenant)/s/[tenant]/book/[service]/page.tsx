import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { getTenantPage } from '@/lib/tenant/page'
import { getCatalogView } from '@/lib/catalog/data'
import { canOrderOnline, loadBookingFlow } from '@/lib/booking/public'
import { BookView } from '@/components/site/pages'
import { BookingFlow } from '@/components/site/booking/BookingFlow'

export async function generateMetadata({ params }: PageProps<'/s/[tenant]/book/[service]'>): Promise<Metadata> {
  const { m } = await getTenantPage((await params).tenant)
  return { title: m.book.title, robots: { index: false } }
}

/** The booking flow starting from one service (catalog "Book" buttons and shared links). */
export default async function BookServicePage({ params }: PageProps<'/s/[tenant]/book/[service]'>) {
  const { tenant, service } = await params
  const { business, m, locale } = await getTenantPage(tenant)
  const data = await loadBookingFlow(business, service)
  if (data?.initialItemId) return <BookingFlow data={data} />
  const view = await getCatalogView(business)
  const item = view.items.find((i) => i.slug === service)
  // A preorder item has its own flow (when the business takes orders online)
  if (item?.bookingMode === 'preorder' && (await canOrderOnline(business))) redirect(`/order/${item.slug}`)
  // An unknown link goes to the service list; an item booked another way (a quote) keeps the
  // contact options
  if (data && (!item || item.bookingMode === 'appointment')) redirect('/book')
  return <BookView business={business} item={item} m={m} locale={locale} />
}
