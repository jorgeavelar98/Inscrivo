import { notFound } from 'next/navigation'
import { getBusinessContext } from '@/lib/auth/access'
import { getEditorCatalog } from '@/lib/catalog/data'
import { CatalogBoard } from '../CatalogBoard'

export default async function CatalogPage({ params }: PageProps<'/app/[biz]/catalog'>) {
  const { biz } = await params
  const { business, can, db } = await getBusinessContext(biz, '/catalog')
  if (!can('catalog:write')) notFound()
  const catalog = await getEditorCatalog(db, business.id)
  return <CatalogBoard businessId={business.id} slug={business.slug} categories={catalog.categories} items={catalog.items.filter((i) => !i.archivedAt)} />
}
