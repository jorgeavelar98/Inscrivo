'use client'

import { usePathname } from 'next/navigation'
import { useMessages } from '@/lib/i18n/provider'
import { visiblePath } from '@/lib/routing'
import { Tabs } from '@/components/ui/Tabs'

/** Sub-navigation of the Website section. Add a tab here when adding a page under /website. */
export function WebsiteTabs({ slug }: { slug: string }) {
  const m = useMessages()
  const path = visiblePath(usePathname())
  const items = [
    { value: '', label: m.website.tabBrand },
    { value: '/content', label: m.website.tabContent },
  ]
  const current = items.slice().reverse().find((i) => path.startsWith(`/${slug}/website${i.value}`))?.value ?? ''
  return <Tabs label={m.website.title} items={items} value={current} hrefFor={(v) => `/${slug}/website${v}`} className="mb-8" />
}
