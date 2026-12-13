import type { Metadata } from 'next'
import { CatalogListPage, catalogListMetadata } from '../_catalog/pages'

export async function generateMetadata({ params }: PageProps<'/s/[tenant]/services'>): Promise<Metadata> {
  return catalogListMetadata((await params).tenant, 'services')
}

export default async function ServicesPage({ params }: PageProps<'/s/[tenant]/services'>) {
  return <CatalogListPage tenantKey={(await params).tenant} kind="services" />
}
