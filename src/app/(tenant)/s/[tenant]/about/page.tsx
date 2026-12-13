import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { getTenantPage } from '@/lib/tenant/page'
import { hasAboutPage } from '@/lib/site/nav'
import { PageHero, SectionStack } from '@/components/site/primitives'
import { AboutSection, Credentials, Highlights, Reviews } from '@/components/site/sections'

export async function generateMetadata({ params }: PageProps<'/s/[tenant]/about'>): Promise<Metadata> {
  const { m } = await getTenantPage((await params).tenant)
  return { title: m.site.about, alternates: { canonical: '/about' } }
}

export default async function AboutPage({ params }: PageProps<'/s/[tenant]/about'>) {
  const { business, m } = await getTenantPage((await params).tenant)
  if (!hasAboutPage(business)) notFound()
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
