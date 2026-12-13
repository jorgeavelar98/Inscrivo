import { notFound } from 'next/navigation'
import { getBusinessContext } from '@/lib/auth/access'
import { getEditorCatalog } from '@/lib/catalog/data'
import { itemInputSchema } from '@/lib/catalog/schema'
import { VERTICAL_TEMPLATES } from '@/lib/businesses/templates'
import { ItemEditor } from '../../ItemEditor'

export default async function NewItemPage({ params, searchParams }: PageProps<'/app/[biz]/catalog/items/new'>) {
  const { biz } = await params
  const { category } = await searchParams
  const { business, can, db } = await getBusinessContext(biz, '/catalog/items/new')
  if (!can('catalog:write')) notFound()
  const catalog = await getEditorCatalog(db, business.id)

  // Start from the vertical's usual item: a 60-minute appointment for salons, a preorder for bakeries
  const first = VERTICAL_TEMPLATES[business.vertical].firstItem
  const categoryId = typeof category === 'string' && catalog.categories.some((c) => c.id === category) ? category : (catalog.categories[0]?.id ?? null)
  const initial = itemInputSchema.parse({
    categoryId,
    name: 'x',
    kind: first.kind,
    bookingMode: first.bookingMode,
    priceType: 'fixed',
    priceCents: 0,
    durationMin: first.durationMin,
  })

  return (
    <ItemEditor
      businessId={business.id}
      slug={business.slug}
      itemId={null}
      initial={{ ...initial, name: '', priceCents: null }}
      categories={catalog.categories}
      templates={catalog.templates}
      staff={catalog.staff}
    />
  )
}
