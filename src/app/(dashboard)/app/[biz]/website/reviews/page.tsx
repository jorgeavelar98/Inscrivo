import { getFeatureContext } from '@/lib/auth/access'
import { ReviewsEditor } from './ReviewsEditor'

export default async function ReviewsPage({ params }: PageProps<'/app/[biz]/website/reviews'>) {
  const { biz } = await params
  const { business } = await getFeatureContext(biz, '/website/reviews', 'website')
  return <ReviewsEditor businessId={business.id} initial={{ reviews: business.site.reviews, ratings: business.site.ratings }} />
}
