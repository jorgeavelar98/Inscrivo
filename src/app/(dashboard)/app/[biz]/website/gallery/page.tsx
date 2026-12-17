import { getFeatureContext } from '@/lib/auth/access'
import { GalleryEditor } from './GalleryEditor'

export default async function GalleryPage({ params }: PageProps<'/app/[biz]/website/gallery'>) {
  const { biz } = await params
  const { business } = await getFeatureContext(biz, '/website/gallery', 'website')
  const { gallery, galleryShowsCatalogPhotos, beforeAfter } = business.site
  return <GalleryEditor businessId={business.id} initial={{ gallery, galleryShowsCatalogPhotos, beforeAfter }} />
}
