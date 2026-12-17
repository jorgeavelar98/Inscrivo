import { allowedFeatures, getBusinessContext } from '@/lib/auth/access'
import { getCatalogView } from '@/lib/catalog/data'
import { getBusinessHours, getUpcomingClosures } from '@/lib/site/data'
import { getMessages } from '@/lib/i18n/server'
import { getSiteUrl } from '@/lib/tenant/resolve'
import PageHeader from '@/components/ui/PageHeader'
import { buttonClasses } from '@/components/ui/Button'
import { Icon } from '@/components/ui/Icon'
import { NavigationScope } from '@/components/ui/navigation'
import { SectionContent, SectionTabs } from '@/components/dashboard/SectionTabs'
import { tabFeatures, tabLinks } from '@/components/dashboard/section-tabs'
import { WEBSITE_TABS } from './tabs'
import { WebsitePreview } from './WebsitePreview'

export default async function WebsiteLayout({ children, params }: LayoutProps<'/app/[biz]/website'>) {
  const { biz } = await params
  const ctx = await getBusinessContext(biz, '/website')
  const { business } = ctx
  // Layouts don't re-render when a tab is tapped, so nothing here depends on which tab is open: the
  // tabs that skip the preview (WEBSITE_TABS) are told apart on the client, by WebsitePreview.
  // The preview shows the public site, read the way the site reads it
  const [m, siteUrl, allowed] = await Promise.all([getMessages(), getSiteUrl(business.slug), allowedFeatures(ctx, tabFeatures(WEBSITE_TABS))])
  const site = allowed.includes('website')
    ? await Promise.all([getCatalogView(business), getBusinessHours(business.id), getUpcomingClosures(business.id, business.timezone)]).then(([catalog, hours, closures]) => ({ business, catalog, hours, closures }))
    : null
  return (
    <>
      <PageHeader
        title={m.website.title}
        description={m.website.description}
        actions={
          <a href={siteUrl} target="_blank" rel="noreferrer" className={buttonClasses({ variant: 'secondary', size: 'sm' })}>
            {m.website.previewSite}
            <Icon name="external" className="h-3.5 w-3.5" />
          </a>
        }
      />
      <NavigationScope>
        <SectionTabs base={`/${business.slug}/website`} label={m.website.title} tabs={tabLinks(WEBSITE_TABS, allowed, m)} />
        {site ? (
          <WebsitePreview site={site}>
            <SectionContent>{children}</SectionContent>
          </WebsitePreview>
        ) : (
          <SectionContent>{children}</SectionContent>
        )}
      </NavigationScope>
    </>
  )
}
