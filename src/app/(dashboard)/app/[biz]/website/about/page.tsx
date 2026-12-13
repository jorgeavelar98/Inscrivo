import { notFound } from 'next/navigation'
import { getBusinessContext } from '@/lib/auth/access'
import { AboutEditor } from './AboutEditor'

export default async function AboutPage({ params }: PageProps<'/app/[biz]/website/about'>) {
  const { biz } = await params
  const { business, can } = await getBusinessContext(biz, '/website/about')
  if (!can('website:write')) notFound()
  return <AboutEditor businessId={business.id} initial={{ highlights: business.site.highlights, credentials: business.site.credentials }} />
}
