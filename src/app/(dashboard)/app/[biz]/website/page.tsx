import { notFound } from 'next/navigation'
import { getBusinessContext } from '@/lib/auth/access'
import { getPublicCatalog } from '@/lib/catalog/data'
import { groupCatalog, previewSample } from '@/lib/catalog/present'
import { getLocale, getMessages } from '@/lib/i18n/server'
import { BrandEditor } from './BrandEditor'

export default async function BrandingPage({ params }: PageProps<'/app/[biz]/website'>) {
  const { biz } = await params
  const { business, can } = await getBusinessContext(biz, '/website')
  if (!can('website:write')) notFound()
  const [catalog, m, locale] = await Promise.all([getPublicCatalog(business.id), getMessages(), getLocale()])
  const sample = previewSample(groupCatalog(catalog.categories, catalog.items, 'public'), business.vertical, m, locale)
  return <BrandEditor businessId={business.id} businessName={business.name} tagline={business.site.tagline} initial={business.brand} sample={sample} />
}
