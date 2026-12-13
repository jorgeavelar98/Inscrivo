import type { Metadata } from 'next'
import { CatalogListPage, catalogListMetadata } from '../_catalog/pages'

export async function generateMetadata({ params }: PageProps<'/s/[tenant]/menu'>): Promise<Metadata> {
  return catalogListMetadata((await params).tenant, 'menu')
}

export default async function MenuPage({ params }: PageProps<'/s/[tenant]/menu'>) {
  return <CatalogListPage tenantKey={(await params).tenant} kind="menu" />
}
