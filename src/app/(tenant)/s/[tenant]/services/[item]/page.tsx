import type { Metadata } from 'next'
import { CatalogItemPage, catalogItemMetadata } from '../../_catalog/pages'

export async function generateMetadata({ params }: PageProps<'/s/[tenant]/services/[item]'>): Promise<Metadata> {
  const { tenant, item } = await params
  return catalogItemMetadata(tenant, item)
}

export default async function ServicesItemPage({ params }: PageProps<'/s/[tenant]/services/[item]'>) {
  const { tenant, item } = await params
  return <CatalogItemPage tenantKey={tenant} kind="services" slug={item} />
}
