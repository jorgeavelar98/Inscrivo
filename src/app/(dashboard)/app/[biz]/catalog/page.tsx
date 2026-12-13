import { notFound } from 'next/navigation'
import { getBusinessContext } from '@/lib/auth/access'
import { getMessages } from '@/lib/i18n/server'
import { getEditorCatalog } from '@/lib/catalog/data'
import { CatalogHeader } from './header'
import { CatalogBoard } from './CatalogBoard'

export default async function CatalogPage({ params }: PageProps<'/app/[biz]/catalog'>) {
  const { biz } = await params
  const { business, can, db } = await getBusinessContext(biz, '/catalog')
  if (!can('catalog:write')) notFound()
  const [m, catalog] = await Promise.all([getMessages(), getEditorCatalog(db, business.id)])
  return (
    <>
      <CatalogHeader m={m} vertical={business.vertical} slug={business.slug} />
      <CatalogBoard businessId={business.id} slug={business.slug} categories={catalog.categories} items={catalog.items.filter((i) => !i.archivedAt)} />
    </>
  )
}
