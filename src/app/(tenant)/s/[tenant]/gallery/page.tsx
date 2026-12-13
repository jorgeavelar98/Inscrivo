import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { getTenantPage } from '@/lib/tenant/page'
import { hasGalleryPage } from '@/lib/site/nav'
import { mediaUrl } from '@/lib/media'
import { getCatalogView } from '@/lib/catalog/data'
import { catalogPhotos } from '@/lib/catalog/present'
import { PageHero, Section, SectionStack } from '@/components/site/primitives'
import { BeforeAfter } from '@/components/site/sections'
import { Gallery } from '@/components/site/Gallery'

export async function generateMetadata({ params }: PageProps<'/s/[tenant]/gallery'>): Promise<Metadata> {
  const { m } = await getTenantPage((await params).tenant)
  return { title: m.site.gallery, alternates: { canonical: '/gallery' } }
}

export default async function GalleryPage({ params }: PageProps<'/s/[tenant]/gallery'>) {
  const { business, m } = await getTenantPage((await params).tenant)
  // The gallery also shows menu/service photos unless the owner turned that off
  const fromCatalog = business.site.galleryShowsCatalogPhotos ? catalogPhotos((await getCatalogView(business)).sections) : []
  if (!hasGalleryPage(business, fromCatalog.length)) notFound()
  const own = business.site.gallery.map((p) => ({ path: p.path, caption: p.caption }))
  const seen = new Set(own.map((p) => p.path))
  const photos = [...own, ...fromCatalog.filter((p) => !seen.has(p.path))].flatMap((p) => {
    const url = mediaUrl(p.path)
    return url ? [{ url, caption: p.caption }] : []
  })
  return (
    <>
      <PageHero title={m.site.gallery} />
      <SectionStack>
        {photos.length > 0 && <Section><Gallery photos={photos} /></Section>}
        <BeforeAfter business={business} m={m} />
      </SectionStack>
    </>
  )
}
