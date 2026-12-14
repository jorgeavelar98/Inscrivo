import { notFound } from 'next/navigation'
import { getBusinessContext } from '@/lib/auth/access'
import { getMessages } from '@/lib/i18n/server'
import { NavigationScope } from '@/components/ui/navigation'
import { SectionContent } from '@/components/dashboard/SectionTabs'
import { CatalogHeader } from '../header'

/**
 * The catalog's list pages (items, templates, archived) share the header and tabs, which stay put
 * while a tapped tab loads. The item editor lives outside this group, without them.
 */
export default async function CatalogListsLayout({ children, params }: LayoutProps<'/app/[biz]/catalog'>) {
  const { biz } = await params
  const { business, can } = await getBusinessContext(biz, '/catalog')
  if (!can('catalog:write')) notFound()
  const m = await getMessages()
  return (
    <NavigationScope>
      <CatalogHeader m={m} vertical={business.vertical} slug={business.slug} />
      <SectionContent>{children}</SectionContent>
    </NavigationScope>
  )
}
