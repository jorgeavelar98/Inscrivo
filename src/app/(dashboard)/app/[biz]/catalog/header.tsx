import type { ReactNode } from 'react'
import type { Vertical } from '@/lib/businesses/model'
import type { Messages } from '@/lib/i18n/messages'
import PageHeader from '@/components/ui/PageHeader'
import { CatalogTabs } from './CatalogTabs'

export function catalogTitle(m: Messages, vertical: Vertical): string {
  return vertical === 'food' ? m.nav.menu : m.nav.catalog
}

/** Title, description and tabs shared by the catalog list pages. */
export function CatalogHeader({ m, vertical, slug, actions }: { m: Messages; vertical: Vertical; slug: string; actions?: ReactNode }) {
  const title = catalogTitle(m, vertical)
  return (
    <>
      <PageHeader title={title} description={m.catalog.description} actions={actions} />
      <CatalogTabs slug={slug} title={title} />
    </>
  )
}
