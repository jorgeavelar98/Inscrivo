import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { getTenantPage } from '@/lib/tenant/page'
import { loadOrderFlow } from '@/lib/booking/public'
import { getCatalogView } from '@/lib/catalog/data'
import { BookView } from '@/components/site/pages'
import { OrderFlow } from '@/components/site/order/OrderFlow'

export async function generateMetadata({ params }: PageProps<'/s/[tenant]/order/[item]'>): Promise<Metadata> {
  const { m } = await getTenantPage((await params).tenant)
  return { title: m.order.title, robots: { index: false } }
}

/** The order flow with one item's sheet open (catalog "Order" buttons and shared links). */
export default async function OrderItemPage({ params }: PageProps<'/s/[tenant]/order/[item]'>) {
  const { tenant, item } = await params
  const { business, m, locale } = await getTenantPage(tenant)
  const data = await loadOrderFlow(business, item)
  if (data?.initialItemId) return <OrderFlow data={data} />
  // An unknown or unorderable item: the menu
  if (data) redirect('/order')
  // No online ordering: the ways to reach the business about this item
  const view = await getCatalogView(business)
  return <BookView business={business} item={view.items.find((i) => i.slug === item)} m={m} locale={locale} />
}
