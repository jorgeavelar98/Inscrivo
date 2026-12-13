import { notFound } from 'next/navigation'
import { getBusinessContext } from '@/lib/auth/access'
import { getMessages } from '@/lib/i18n/server'
import { getEditorCatalog } from '@/lib/catalog/data'
import { CatalogHeader } from '../header'
import { ArchivedList } from './ArchivedList'

export default async function ArchivedPage({ params }: PageProps<'/app/[biz]/catalog/archived'>) {
  const { biz } = await params
  const { business, can, db } = await getBusinessContext(biz, '/catalog/archived')
  if (!can('catalog:write')) notFound()
  const [m, catalog] = await Promise.all([getMessages(), getEditorCatalog(db, business.id)])
  const archived = catalog.items
    .filter((i) => i.archivedAt)
    .sort((a, b) => (b.archivedAt ?? '').localeCompare(a.archivedAt ?? ''))
  return (
    <>
      <CatalogHeader m={m} vertical={business.vertical} slug={business.slug} />
      <ArchivedList businessId={business.id} items={archived} />
    </>
  )
}
