import type { Metadata } from 'next'
import { I18nProvider } from '@/lib/i18n/provider'
import { getTenantPage } from '@/lib/tenant/page'
import { brandCssVars, googleFontsUrl } from '@/lib/branding/css'
import { getPrimaryAction, getSiteNav } from '@/lib/site/nav'
import { catalogNavOptions, getCatalogView } from '@/lib/catalog/data'
import { mediaUrl } from '@/lib/media'
import { tenantUrl } from '@/lib/brand'
import { SiteHeader } from '@/components/site/SiteHeader'
import { SiteFooter } from '@/components/site/SiteFooter'
import { AnnouncementBar } from '@/components/site/AnnouncementBar'

export async function generateMetadata({ params }: LayoutProps<'/s/[tenant]'>): Promise<Metadata> {
  const { business, primaryDomain } = await getTenantPage((await params).tenant)
  const { seo, tagline, description } = business.site
  const title = seo.title ?? business.name
  const desc = seo.description ?? description ?? tagline ?? undefined
  const image = mediaUrl(seo.ogImage ?? business.brand.heroImage)
  const icon = mediaUrl(business.brand.logo)
  return {
    metadataBase: new URL(tenantUrl(business.slug, '/', primaryDomain)),
    title: { default: title, template: `%s | ${business.name}` },
    description: desc,
    icons: icon ? { icon } : undefined,
    alternates: { canonical: '/' },
    openGraph: { title, description: desc, siteName: business.name, type: 'website', images: image ? [image] : [] },
    twitter: { card: image ? 'summary_large_image' : 'summary', title, description: desc },
  }
}

/**
 * The frame of every tenant site: the business's brand as CSS variables and fonts, header,
 * announcement and footer. Reached through the proxy rewrite <slug>.<root>/x -> /s/<slug>/x.
 */
export default async function TenantLayout({ children, params }: LayoutProps<'/s/[tenant]'>) {
  const { business, m, locale } = await getTenantPage((await params).tenant)
  const links = getSiteNav(business, m, catalogNavOptions(await getCatalogView(business)))
  const announcement = business.site.announcement

  return (
    <I18nProvider initialLocale={locale}>
      <link rel="stylesheet" href={googleFontsUrl(business.brand)} />
      <div style={brandCssVars(business.brand) as React.CSSProperties} className="flex min-h-full flex-1 flex-col bg-site-bg font-body text-site-text">
        {announcement && <AnnouncementBar text={announcement.text} tone={announcement.tone} storageKey={business.id} />}
        <SiteHeader name={business.name} logoUrl={mediaUrl(business.brand.logo)} links={links} action={getPrimaryAction(business, m)} />
        <main className="flex-1">{children}</main>
        <SiteFooter business={business} links={links} m={m} />
      </div>
    </I18nProvider>
  )
}
