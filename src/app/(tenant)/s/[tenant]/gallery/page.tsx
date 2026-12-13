import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { getTenantPage } from '@/lib/tenant/page'
import { hasGalleryPage } from '@/lib/site/nav'
import { getCatalogView } from '@/lib/catalog/data'
import { catalogPhotos } from '@/lib/catalog/present'
import { GalleryView } from '@/components/site/pages'

export async function generateMetadata({ params }: PageProps<'/s/[tenant]/gallery'>): Promise<Metadata> {
  const { m } = await getTenantPage((await params).tenant)
  return { title: m.site.gallery, alternates: { canonical: '/gallery' } }
}

export default async function GalleryPage({ params }: PageProps<'/s/[tenant]/gallery'>) {
  const { business, m } = await getTenantPage((await params).tenant)
  // The gallery also shows menu/service photos unless the owner turned that off
  const fromCatalog = business.site.galleryShowsCatalogPhotos ? catalogPhotos((await getCatalogView(business)).sections) : []
  if (!hasGalleryPage(business, fromCatalog.length)) notFound()
  return <GalleryView business={business} fromCatalog={fromCatalog} m={m} />
}
