import { getFeatureContext } from '@/lib/auth/access'
import { AboutEditor } from './AboutEditor'

export default async function AboutPage({ params }: PageProps<'/app/[biz]/website/about'>) {
  const { biz } = await params
  const { business } = await getFeatureContext(biz, '/website/about', 'website')
  return <AboutEditor businessId={business.id} initial={{ highlights: business.site.highlights, credentials: business.site.credentials }} />
}
