import { notFound } from 'next/navigation'
import { getBusinessContext } from '@/lib/auth/access'
import { getCatalogView } from '@/lib/catalog/data'
import { HomeEditor } from './HomeEditor'

export default async function HomePage({ params }: PageProps<'/app/[biz]/website/home'>) {
  const { biz } = await params
  const { business, can } = await getBusinessContext(biz, '/website/home')
  if (!can('website:write')) notFound()
  const { bookable, orderable } = await getCatalogView(business)
  const { hero, cta, orderLinks } = business.site
  return (
    <HomeEditor
      businessId={business.id}
      initial={{ hero, cta, orderLinks }}
      context={{ name: business.name, tagline: business.site.tagline, phone: business.contact.phone, entitlements: business.entitlements, vertical: business.vertical, bookable, orderable }}
    />
  )
}
