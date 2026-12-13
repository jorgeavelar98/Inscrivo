import type { Metadata } from 'next'
import { notFound, redirect } from 'next/navigation'
import { getTenantPage } from '@/lib/tenant/page'
import { getCatalogView } from '@/lib/catalog/data'
import { catalogPath, priceLabel, type CatalogPageKind } from '@/lib/catalog/present'
import { mediaUrl } from '@/lib/media'
import { ItemDetail } from '@/components/site/catalog'
import { CatalogListView } from '@/components/site/pages'

/**
 * /services and /menu are the same page under two names; which one a business uses follows its
 * vertical and catalog (catalogPageKind). Asking for the other name redirects, so a link shared
 * before a bakery added its first service, say, still lands on the right page.
 */

export async function catalogListMetadata(key: string, kind: CatalogPageKind): Promise<Metadata> {
  const { business, m } = await getTenantPage(key)
  const view = await getCatalogView(business)
  const title = view.kind === 'menu' ? m.site.menu : m.site.services
  return { title, alternates: { canonical: catalogPath(view.kind) }, robots: view.kind === kind ? undefined : { index: false } }
}

export async function CatalogListPage({ tenantKey, kind }: { tenantKey: string; kind: CatalogPageKind }) {
  const { business, m, locale } = await getTenantPage(tenantKey)
  const view = await getCatalogView(business)
  if (!view.sections.length) notFound()
  if (view.kind !== kind) redirect(catalogPath(view.kind))
  return <CatalogListView business={business} catalog={view} m={m} locale={locale} />
}

async function findItem(key: string, slug: string) {
  const page = await getTenantPage(key)
  const view = await getCatalogView(page.business)
  // Unlisted (hidden) items still have a page: owners share their links directly
  return { ...page, view, item: view.items.find((i) => i.slug === slug) ?? null }
}

export async function catalogItemMetadata(key: string, slug: string): Promise<Metadata> {
  const { view, item, m, locale } = await findItem(key, slug)
  if (!item) return {}
  const image = mediaUrl(item.photos[0]?.path)
  const description = item.description?.slice(0, 160) ?? `${item.name} · ${priceLabel(item, m, locale)}`
  return {
    title: item.name,
    description,
    alternates: { canonical: catalogPath(view.kind, item.slug) },
    openGraph: { title: item.name, description, images: image ? [image] : [] },
    robots: item.isVisible ? undefined : { index: false },
  }
}

export async function CatalogItemPage({ tenantKey, kind, slug }: { tenantKey: string; kind: CatalogPageKind; slug: string }) {
  const { view, item, m, locale } = await findItem(tenantKey, slug)
  if (!item) notFound()
  if (view.kind !== kind) redirect(catalogPath(view.kind, item.slug))
  return <ItemDetail item={item} kind={view.kind} m={m} locale={locale} />
}
