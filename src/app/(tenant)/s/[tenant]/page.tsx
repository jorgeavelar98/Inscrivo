import { getTenantPage } from '@/lib/tenant/page'
import { getBusinessHours, getUpcomingClosures } from '@/lib/site/data'
import { getPrimaryAction } from '@/lib/site/nav'
import { getCatalogView } from '@/lib/catalog/data'
import { CatalogPreview } from '@/components/site/catalog'
import { SectionStack } from '@/components/site/primitives'
import { AboutSection, ContactSection, Credentials, Hero, Highlights, HoursSection, Reviews } from '@/components/site/sections'

export default async function TenantHome({ params }: PageProps<'/s/[tenant]'>) {
  const { business, m, locale } = await getTenantPage((await params).tenant)
  const [hours, closures, catalog] = await Promise.all([getBusinessHours(business.id), getUpcomingClosures(business.id, business.timezone), getCatalogView(business)])
  const action = getPrimaryAction(business, m)
  return (
    <>
      <Hero business={business} action={action} secondary={action.href !== '/contact' ? { href: '/contact', label: m.site.contact } : null} />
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
