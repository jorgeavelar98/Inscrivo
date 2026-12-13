import { notFound } from 'next/navigation'
import { getBusinessContext } from '@/lib/auth/access'
import { BrandEditor } from './BrandEditor'

export default async function BrandingPage({ params }: PageProps<'/app/[biz]/website'>) {
  const { biz } = await params
  const { business, can } = await getBusinessContext(biz, '/website')
  if (!can('website:write')) notFound()
  return <BrandEditor businessId={business.id} businessName={business.name} tagline={business.site.tagline} initial={business.brand} />
}
