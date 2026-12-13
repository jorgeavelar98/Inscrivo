import { notFound } from 'next/navigation'
import { getBusinessContext } from '@/lib/auth/access'
import { getMessages } from '@/lib/i18n/server'
import { getEditorCatalog } from '@/lib/catalog/data'
import { CatalogHeader } from '../header'
import { TemplatesEditor } from './TemplatesEditor'

export default async function TemplatesPage({ params }: PageProps<'/app/[biz]/catalog/templates'>) {
  const { biz } = await params
  const { business, can, db } = await getBusinessContext(biz, '/catalog/templates')
  if (!can('catalog:write')) notFound()
  const [m, catalog] = await Promise.all([getMessages(), getEditorCatalog(db, business.id)])
  return (
    <>
      <CatalogHeader m={m} vertical={business.vertical} slug={business.slug} />
      <TemplatesEditor businessId={business.id} templates={catalog.templates} showDuration={business.vertical !== 'food'} />
    </>
  )
}
