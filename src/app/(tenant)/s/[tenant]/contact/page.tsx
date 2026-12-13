import type { Metadata } from 'next'
import { getTenantPage } from '@/lib/tenant/page'
import { getBusinessHours, getUpcomingClosures } from '@/lib/site/data'
import { PageHero, SectionStack } from '@/components/site/primitives'
import { ContactSection, HoursSection } from '@/components/site/sections'

export async function generateMetadata({ params }: PageProps<'/s/[tenant]/contact'>): Promise<Metadata> {
  const { m } = await getTenantPage((await params).tenant)
  return { title: m.site.contact, alternates: { canonical: '/contact' } }
}

export default async function ContactPage({ params }: PageProps<'/s/[tenant]/contact'>) {
  const { business, m, locale } = await getTenantPage((await params).tenant)
  const [hours, closures] = await Promise.all([getBusinessHours(business.id), getUpcomingClosures(business.id, business.timezone)])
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
