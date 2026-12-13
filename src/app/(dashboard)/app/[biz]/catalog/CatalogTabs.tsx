'use client'

import { useMessages } from '@/lib/i18n/provider'
import { SectionTabs } from '@/components/dashboard/SectionTabs'

/** Sub-navigation of the catalog section. Add a tab here when adding a page under /catalog. */
export function CatalogTabs({ slug, title }: { slug: string; title: string }) {
  const m = useMessages()
  return (
    <SectionTabs
      base={`/${slug}/catalog`}
      label={title}
      className="mb-6"
      tabs={[
        { path: '', label: m.catalog.tabItems },
        { path: '/templates', label: m.catalog.tabTemplates },
        { path: '/archived', label: m.catalog.tabArchived },
      ]}
    />
  )
}
