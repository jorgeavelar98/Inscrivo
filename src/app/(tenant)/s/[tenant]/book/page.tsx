import type { Metadata } from 'next'
import { getTenantPage } from '@/lib/tenant/page'
import { getCatalogView } from '@/lib/catalog/data'
import { priceLabel } from '@/lib/catalog/present'
import { fmt } from '@/lib/i18n/locale'
import { PageHero, Section, siteButtonClasses } from '@/components/site/primitives'
import { Icon } from '@/components/ui/Icon'

export async function generateMetadata({ params }: PageProps<'/s/[tenant]/book'>): Promise<Metadata> {
  const { m } = await getTenantPage((await params).tenant)
  return { title: m.site.book, robots: { index: false } }
}

/**
 * Placeholder until Phase 3 builds the booking flow here. Catalog "Book" buttons already point at
 * /book?item=<slug>, so this keeps the chosen item and offers the ways to reach the business.
 */
export default async function BookPlaceholder({ params, searchParams }: PageProps<'/s/[tenant]/book'>) {
  const { business, m, locale } = await getTenantPage((await params).tenant)
  const { item: slug } = await searchParams
  const view = await getCatalogView(business)
  const item = typeof slug === 'string' ? view.items.find((i) => i.slug === slug) : undefined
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
