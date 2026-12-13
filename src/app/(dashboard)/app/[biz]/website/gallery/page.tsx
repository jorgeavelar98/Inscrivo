import { notFound } from 'next/navigation'
import { getBusinessContext } from '@/lib/auth/access'
import { GalleryEditor } from './GalleryEditor'

export default async function GalleryPage({ params }: PageProps<'/app/[biz]/website/gallery'>) {
  const { biz } = await params
  const { business, can } = await getBusinessContext(biz, '/website/gallery')
  if (!can('website:write')) notFound()
  const { gallery, galleryShowsCatalogPhotos, beforeAfter } = business.site
  return <GalleryEditor businessId={business.id} initial={{ gallery, galleryShowsCatalogPhotos, beforeAfter }} />
}
