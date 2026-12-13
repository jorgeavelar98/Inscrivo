import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { getTenantPage } from '@/lib/tenant/page'
import { hasAboutPage } from '@/lib/site/nav'
import { AboutView } from '@/components/site/pages'

export async function generateMetadata({ params }: PageProps<'/s/[tenant]/about'>): Promise<Metadata> {
  const { m } = await getTenantPage((await params).tenant)
  return { title: m.site.about, alternates: { canonical: '/about' } }
}

export default async function AboutPage({ params }: PageProps<'/s/[tenant]/about'>) {
  const { business, m } = await getTenantPage((await params).tenant)
  if (!hasAboutPage(business)) notFound()
  return <AboutView business={business} m={m} />
}
