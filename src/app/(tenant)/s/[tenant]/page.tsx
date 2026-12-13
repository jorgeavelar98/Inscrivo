import { getTenantPage } from '@/lib/tenant/page'
import { getBusinessHours, getUpcomingClosures } from '@/lib/site/data'
import { getCatalogView } from '@/lib/catalog/data'
import { HomeView } from '@/components/site/pages'

export default async function TenantHome({ params }: PageProps<'/s/[tenant]'>) {
  const { business, m, locale } = await getTenantPage((await params).tenant)
  const [hours, closures, catalog] = await Promise.all([getBusinessHours(business.id), getUpcomingClosures(business.id, business.timezone), getCatalogView(business)])
  return <HomeView business={business} catalog={catalog} hours={hours} closures={closures} m={m} locale={locale} />
}
