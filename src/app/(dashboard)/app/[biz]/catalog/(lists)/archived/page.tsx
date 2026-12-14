import { notFound } from 'next/navigation'
import { getBusinessContext } from '@/lib/auth/access'
import { getEditorCatalog } from '@/lib/catalog/data'
import { ArchivedList } from './ArchivedList'

export default async function ArchivedPage({ params }: PageProps<'/app/[biz]/catalog/archived'>) {
  const { biz } = await params
  const { business, can, db } = await getBusinessContext(biz, '/catalog/archived')
  if (!can('catalog:write')) notFound()
  const catalog = await getEditorCatalog(db, business.id)
  const archived = catalog.items
    .filter((i) => i.archivedAt)
    .sort((a, b) => (b.archivedAt ?? '').localeCompare(a.archivedAt ?? ''))
  return <ArchivedList businessId={business.id} items={archived} />
}
