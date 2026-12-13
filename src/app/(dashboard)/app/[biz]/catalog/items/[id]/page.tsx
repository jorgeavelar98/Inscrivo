import { notFound } from 'next/navigation'
import { getBusinessContext } from '@/lib/auth/access'
import { getEditorCatalog } from '@/lib/catalog/data'
import { itemToInput } from '@/lib/catalog/model'
import { ItemEditor } from '../../ItemEditor'

export default async function EditItemPage({ params }: PageProps<'/app/[biz]/catalog/items/[id]'>) {
  const { biz, id } = await params
  const { business, can, db } = await getBusinessContext(biz, `/catalog/items/${id}`)
  if (!can('catalog:write')) notFound()
  const catalog = await getEditorCatalog(db, business.id)
  const item = catalog.items.find((i) => i.id === id)
  if (!item) notFound()

  return (
    <ItemEditor
      businessId={business.id}
      slug={business.slug}
      itemId={item.id}
      initial={itemToInput(item, catalog.staffByItem[item.id] ?? [])}
      categories={catalog.categories}
      templates={catalog.templates}
      staff={catalog.staff}
    />
  )
}
