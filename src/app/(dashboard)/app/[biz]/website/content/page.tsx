import { notFound } from 'next/navigation'
import { getBusinessContext } from '@/lib/auth/access'
import { ContentForm } from './ContentForm'

export default async function ContentPage({ params }: PageProps<'/app/[biz]/website/content'>) {
  const { biz } = await params
  const { business, can } = await getBusinessContext(biz, '/website/content')
  if (!can('website:write')) notFound()
  return (
    <ContentForm
      businessId={business.id}
      initial={{
        name: business.name,
        industry: business.industry,
        contact: business.contact,
        address: business.address,
        site: {
          tagline: business.site.tagline,
          description: business.site.description,
          story: business.site.story,
          foundedYear: business.site.foundedYear,
          priceRange: business.site.priceRange,
          mapEmbedUrl: business.site.mapEmbedUrl,
          social: business.site.social,
          announcement: business.site.announcement,
          seo: business.site.seo,
        },
      }}
    />
  )
}
