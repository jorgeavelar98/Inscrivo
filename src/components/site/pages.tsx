/**
 * The pages of a tenant site, drawn from data passed in. The tenant routes load the data and
 * render these; the dashboard's live preview renders them from the owner's unsaved edits. Nothing
 * here fetches or is server-only, so both sides can use them.
 */
import type { CSSProperties, ReactNode } from 'react'
import type { Business } from '@/lib/businesses/model'
import type { Messages } from '@/lib/i18n/messages'
import type { PublicCatalogView } from '@/lib/catalog/data'
import type { CatalogItem } from '@/lib/catalog/schema'
import type { WeeklyHoursRow } from '@/lib/availability/appointments'
import type { Closure } from '@/lib/hours/model'
import { brandCssVars } from '@/lib/branding/css'
import { catalogNavOptions, priceLabel } from '@/lib/catalog/present'
import { getPrimaryAction, getSiteNav, type SiteNavLink } from '@/lib/site/nav'
import { mediaUrl } from '@/lib/media'
import { fmt } from '@/lib/i18n/locale'
import { Icon } from '@/components/ui/Icon'
import { NavigationScope, PendingContent } from '@/components/ui/navigation'
import { SitePageSkeleton } from './PageSkeleton'
import { AnnouncementBar } from './AnnouncementBar'
import { SiteHeader } from './SiteHeader'
import { SiteFooter } from './SiteFooter'
import { CatalogPreview, CatalogSections } from './catalog'
import { Gallery } from './Gallery'
import { PageHero, Section, SectionStack, SiteButtonLink, siteButtonClasses } from './primitives'
import { AboutSection, BeforeAfter, ContactSection, Credentials, Hero, Highlights, HoursSection, OrderLinks, Reviews } from './sections'

/** Everything needed to draw any page of a site. */
export interface SiteData {
  business: Business
  catalog: PublicCatalogView
  hours: WeeklyHoursRow[]
  closures: Closure[]
}

/**
 * The frame of every page: brand variables, announcement, header and footer. A tapped link shows
 * as current at once and the page area shows a skeleton until the page arrives (client-side, so
 * tenant routes keep real 404 and redirect status codes; they must not have a loading.tsx).
 */
export function SiteShell({ business, catalog, m, children }: { business: Business; catalog: PublicCatalogView; m: Messages; children: ReactNode }) {
  const links = getSiteNav(business, m, catalogNavOptions(catalog))
  const announcement = business.site.announcement
  return (
    <div style={brandCssVars(business.brand) as CSSProperties} className="flex min-h-full flex-1 flex-col bg-site-bg font-body text-site-text">
      {announcement && <AnnouncementBar text={announcement.text} tone={announcement.tone} storageKey={business.id} />}
      <NavigationScope>
        <SiteHeader
          name={business.name}
          logoUrl={mediaUrl(business.brand.logo)}
          links={links}
          account={accountLink(business, m, catalog)}
          action={getPrimaryAction(business, m, { bookable: catalog.bookable, orderable: catalog.orderable })}
        />
        <main className="flex-1">
          <PendingContent fallback={<SitePageSkeleton />}>{children}</PendingContent>
        </main>
        <SiteFooter business={business} links={links} m={m} />
      </NavigationScope>
    </div>
  )
}

/** "My bookings" (or "My orders"): a customer's own bookings, where the site takes them online */
function accountLink(business: Business, m: Messages, catalog: PublicCatalogView): SiteNavLink | null {
  if (!business.entitlements.booking || !(catalog.bookable || catalog.orderable)) return null
  return { href: '/account', label: catalog.bookable ? m.site.myBookings : m.site.myOrders }
}

export function HomeView({ business, catalog, hours, closures, m, locale }: SiteData & { m: Messages; locale: string }) {
  const action = getPrimaryAction(business, m, { bookable: catalog.bookable, orderable: catalog.orderable })
  return (
    <>
      <Hero business={business} m={m} action={action} secondary={action.href !== '/contact' ? { href: '/contact', label: m.site.contact } : null} />
      <SectionStack>
        <CatalogPreview view={catalog} m={m} locale={locale} />
        <AboutSection business={business} m={m} />
        <Highlights business={business} m={m} />
        <Credentials business={business} m={m} />
        <Reviews business={business} m={m} />
        <HoursSection hours={hours} closures={closures} m={m} locale={locale} />
        <ContactSection business={business} m={m} />
      </SectionStack>
    </>
  )
}

/** /services or /menu (catalogPageKind decides which). */
export function CatalogListView({ business, catalog, m, locale }: { business: Business; catalog: PublicCatalogView; m: Messages; locale: string }) {
  return (
    <>
      <PageHero title={catalog.kind === 'menu' ? m.site.ourMenu : m.site.ourServices} subtitle={business.site.tagline} />
      <OrderLinks links={business.site.orderLinks} m={m} className="mx-auto mt-8 max-w-5xl justify-center px-4" />
      <CatalogSections view={catalog} m={m} locale={locale} />
    </>
  )
}

export function AboutView({ business, m }: { business: Business; m: Messages }) {
  return (
    <>
      <PageHero title={m.site.about} subtitle={business.site.tagline} />
      <SectionStack>
        <AboutSection business={business} m={m} full />
        <Highlights business={business} m={m} />
        <Credentials business={business} m={m} />
        <Reviews business={business} m={m} />
      </SectionStack>
    </>
  )
}

/** `fromCatalog`: the menu/service photos the gallery may show (none when the owner turned that off). */
export function GalleryView({ business, fromCatalog, m }: { business: Business; fromCatalog: { path: string; caption: string | null }[]; m: Messages }) {
  const own = business.site.gallery.map((p) => ({ path: p.path, caption: p.caption }))
  const seen = new Set(own.map((p) => p.path))
  const photos = [...own, ...fromCatalog.filter((p) => !seen.has(p.path))].flatMap((p) => {
    const url = mediaUrl(p.path)
    return url ? [{ url, caption: p.caption }] : []
  })
  return (
    <>
      <PageHero title={m.site.gallery} />
      <SectionStack>
        {photos.length > 0 && <Section><Gallery photos={photos} /></Section>}
        <BeforeAfter business={business} m={m} />
      </SectionStack>
    </>
  )
}

export function ContactView({ business, hours, closures, m, locale }: { business: Business; hours: WeeklyHoursRow[]; closures: Closure[]; m: Messages; locale: string }) {
  return (
    <>
      <PageHero title={m.site.contact} subtitle={business.site.tagline} />
      <SectionStack>
        <ContactSection business={business} m={m} />
        <HoursSection hours={hours} closures={closures} m={m} locale={locale} />
      </SectionStack>
    </>
  )
}

/**
 * /book when the business can't take this booking online (no booking plan, no bookable
 * appointment, or an item booked another way): keeps the chosen item and offers the ways to reach
 * the business. Also what the dashboard's phone preview shows for /book.
 */
export function BookView({ business, item, m, locale }: { business: Business; item: CatalogItem | undefined; m: Messages; locale: string }) {
  const { phone, email } = business.contact
  return (
    <>
      <PageHero title={m.site.bookingSoonTitle} subtitle={m.site.bookingSoonBody} />
      <Section>
        <div className="mx-auto flex max-w-xl flex-col items-center gap-6 text-center">
          {item && (
            <p className="rounded-2xl bg-site-surface px-5 py-3 ring-1 ring-site-border">
              {fmt(m.site.youPicked, { item: item.name })} · <span className="font-semibold text-brand">{priceLabel(item, m, locale)}</span>
            </p>
          )}
          <div className="flex flex-col gap-3 sm:flex-row">
            {phone && (
              <a href={`tel:${phone.replace(/[^\d+]/g, '')}`} className={siteButtonClasses('solid', 'lg')}>
                <Icon name="phone" className="h-5 w-5" />
                {m.site.callUs}
              </a>
            )}
            {email && (
              <a href={`mailto:${email}${item ? `?subject=${encodeURIComponent(item.name)}` : ''}`} className={siteButtonClasses(phone ? 'outline' : 'solid', 'lg')}>
                <Icon name="mail" className="h-5 w-5" />
                {m.site.emailUs}
              </a>
            )}
            {!phone && !email && <a href="/contact" className={siteButtonClasses('solid', 'lg')}>{m.site.contact}</a>}
          </div>
        </div>
      </Section>
    </>
  )
}

/** A missing page inside an existing site (keeps the site's header and branding). */
export function NotFoundView({ m }: { m: Messages }) {
  return (
    <div className="mx-auto max-w-xl px-4 py-24 text-center">
      <h1 className="font-heading text-3xl font-bold">{m.site.notFoundTitle}</h1>
      <p className="mt-3 text-site-muted">{m.site.notFoundBody}</p>
      <SiteButtonLink href="/" className="mt-8">{m.site.backHome}</SiteButtonLink>
    </div>
  )
}
