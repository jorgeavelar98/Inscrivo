import { getFeatureContext } from '@/lib/auth/access'
import { BrandEditor } from './BrandEditor'

export default async function BrandingPage({ params }: PageProps<'/app/[biz]/website'>) {
  const { biz } = await params
  const { business } = await getFeatureContext(biz, '/website', 'website')
  return <BrandEditor businessId={business.id} initial={business.brand} />
}
