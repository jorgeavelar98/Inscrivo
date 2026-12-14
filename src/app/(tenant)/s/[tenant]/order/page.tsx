import type { Metadata } from 'next'
import { getTenantPage } from '@/lib/tenant/page'
import { loadOrderFlow } from '@/lib/booking/public'
import { BookView } from '@/components/site/pages'
import { OrderFlow } from '@/components/site/order/OrderFlow'

export async function generateMetadata({ params }: PageProps<'/s/[tenant]/order'>): Promise<Metadata> {
  const { m } = await getTenantPage((await params).tenant)
  return { title: m.order.title, robots: { index: false } }
}

/** The pickup order flow (menu, cart, pickup window, details). */
export default async function OrderPage({ params }: PageProps<'/s/[tenant]/order'>) {
  const { business, m, locale } = await getTenantPage((await params).tenant)
  const data = await loadOrderFlow(business, null)
  if (data) return <OrderFlow data={data} />
  // No online ordering: the ways to reach the business instead
  return <BookView business={business} item={undefined} m={m} locale={locale} />
}
