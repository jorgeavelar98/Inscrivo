import { getBusinessContext } from '@/lib/auth/access'
import { getCatalogView } from '@/lib/catalog/data'
import { getBusinessHours, getUpcomingClosures } from '@/lib/site/data'
import { getMessages } from '@/lib/i18n/server'
import PageHeader from '@/components/ui/PageHeader'
import { WebsiteTabs } from './WebsiteTabs'
import { WebsitePreview } from './WebsitePreview'

export default async function WebsiteLayout({ children, params }: LayoutProps<'/app/[biz]/website'>) {
  const { biz } = await params
  const { business, can } = await getBusinessContext(biz, '/website')
  const m = await getMessages()
  // The preview shows the public site, read the way the site reads it
  const site = can('website:write')
    ? await Promise.all([getCatalogView(business), getBusinessHours(business.id), getUpcomingClosures(business.id, business.timezone)]).then(([catalog, hours, closures]) => ({ business, catalog, hours, closures }))
    : null
  return (
    <>
      <PageHeader title={m.website.title} description={m.website.description} />
      <WebsiteTabs slug={business.slug} />
      {site ? <WebsitePreview site={site}>{children}</WebsitePreview> : children}
    </>
  )
}
