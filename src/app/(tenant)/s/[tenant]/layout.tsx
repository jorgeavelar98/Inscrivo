import type { Metadata } from 'next'
import { I18nProvider } from '@/lib/i18n/provider'
import { getTenantPage } from '@/lib/tenant/page'
import { googleFontsUrl } from '@/lib/branding/css'
import { getCatalogView } from '@/lib/catalog/data'
import { mediaUrl } from '@/lib/media'
import { tenantUrl } from '@/lib/brand'
import { SiteShell } from '@/components/site/pages'
import { getBusinessHours } from '@/lib/site/data'
import { jsonLdScript, localBusinessJsonLd } from '@/lib/site/structured-data'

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
  const { business, primaryDomain, m, locale } = await getTenantPage((await params).tenant)
  const [view, hours] = await Promise.all([getCatalogView(business), getBusinessHours(business.id)])
  const jsonLd = localBusinessJsonLd({
    business,
    url: tenantUrl(business.slug, '/', primaryDomain),
    hours,
    logoUrl: mediaUrl(business.brand.logo),
    imageUrl: mediaUrl(business.site.seo.ogImage ?? business.brand.heroImage),
  })

  return (
    <I18nProvider initialLocale={locale}>
      <link rel="stylesheet" href={googleFontsUrl(business.brand)} />
      {/* Escaped by jsonLdScript (`<` becomes \u003c), so owner text can't end the tag */}
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdScript(jsonLd) }} />
      <SiteShell business={business} catalog={view} m={m}>{children}</SiteShell>
    </I18nProvider>
  )
}
