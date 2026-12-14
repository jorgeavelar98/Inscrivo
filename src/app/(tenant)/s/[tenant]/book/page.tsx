import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { getTenantPage } from '@/lib/tenant/page'
import { loadBookingFlow } from '@/lib/booking/public'
import { BookView } from '@/components/site/pages'
import { BookingFlow } from '@/components/site/booking/BookingFlow'

export async function generateMetadata({ params }: PageProps<'/s/[tenant]/book'>): Promise<Metadata> {
  const { m } = await getTenantPage((await params).tenant)
  return { title: m.book.title, robots: { index: false } }
}

/** The booking flow; older links (/book?item=<slug>) move to /book/<slug>. */
export default async function BookPage({ params, searchParams }: PageProps<'/s/[tenant]/book'>) {
  const { business, m, locale } = await getTenantPage((await params).tenant)
  const { item } = await searchParams
  if (typeof item === 'string' && /^[a-z0-9-]{1,80}$/.test(item)) redirect(`/book/${item}`)
  const data = await loadBookingFlow(business, null)
  if (data) return <BookingFlow data={data} />
  // No online booking: the ways to reach the business instead
  return <BookView business={business} item={undefined} m={m} locale={locale} />
}
