import { notFound } from 'next/navigation'
import { getBusinessContext } from '@/lib/auth/access'
import { getEditorCatalog } from '@/lib/catalog/data'
import { TemplatesEditor } from './TemplatesEditor'

export default async function TemplatesPage({ params }: PageProps<'/app/[biz]/catalog/templates'>) {
  const { biz } = await params
  const { business, can, db } = await getBusinessContext(biz, '/catalog/templates')
  if (!can('catalog:write')) notFound()
  const catalog = await getEditorCatalog(db, business.id)
  return <TemplatesEditor businessId={business.id} templates={catalog.templates} showDuration={business.vertical !== 'food'} />
}
