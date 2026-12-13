import type { Metadata } from 'next'
import { getTenantPage } from '@/lib/tenant/page'
import { getCatalogView } from '@/lib/catalog/data'
import { BookView } from '@/components/site/pages'

export async function generateMetadata({ params }: PageProps<'/s/[tenant]/book'>): Promise<Metadata> {
  const { m } = await getTenantPage((await params).tenant)
  return { title: m.site.book, robots: { index: false } }
}

export default async function BookPlaceholder({ params, searchParams }: PageProps<'/s/[tenant]/book'>) {
  const { business, m, locale } = await getTenantPage((await params).tenant)
  const { item: slug } = await searchParams
  const view = await getCatalogView(business)
  const item = typeof slug === 'string' ? view.items.find((i) => i.slug === slug) : undefined
  return <BookView business={business} item={item} m={m} locale={locale} />
}
