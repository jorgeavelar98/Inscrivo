import { notFound } from 'next/navigation'
import { getBusinessContext } from '@/lib/auth/access'
import { ReviewsEditor } from './ReviewsEditor'

export default async function ReviewsPage({ params }: PageProps<'/app/[biz]/website/reviews'>) {
  const { biz } = await params
  const { business, can } = await getBusinessContext(biz, '/website/reviews')
  if (!can('website:write')) notFound()
  return <ReviewsEditor businessId={business.id} initial={{ reviews: business.site.reviews, ratings: business.site.ratings }} />
}
