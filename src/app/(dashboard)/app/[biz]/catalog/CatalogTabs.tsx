'use client'

import { usePathname } from 'next/navigation'
import { useMessages } from '@/lib/i18n/provider'
import { visiblePath } from '@/lib/routing'
import { Tabs } from '@/components/ui/Tabs'

/** Sub-navigation of the catalog section. Add a tab here when adding a page under /catalog. */
export function CatalogTabs({ slug, title }: { slug: string; title: string }) {
  const m = useMessages()
  const path = visiblePath(usePathname())
  const items = [
    { value: '', label: m.catalog.tabItems },
    { value: '/templates', label: m.catalog.tabTemplates },
    { value: '/archived', label: m.catalog.tabArchived },
  ]
  const current = items.slice().reverse().find((i) => path.startsWith(`/${slug}/catalog${i.value}`))?.value ?? ''
  return <Tabs label={title} items={items} value={current} hrefFor={(v) => `/${slug}/catalog${v}`} className="mb-6" />
}
