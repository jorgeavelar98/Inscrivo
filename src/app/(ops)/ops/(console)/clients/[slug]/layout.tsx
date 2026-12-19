import { notFound } from 'next/navigation'
import { requireOperator } from '@/lib/operator-auth'
import { createAdminClient } from '@/lib/supabase/admin'
import { maybeOne } from '@/lib/supabase/read'
import PageHeader from '@/components/ui/PageHeader'
import { NavLink, NavigationScope } from '@/components/ui/navigation'
import { SectionContent, SectionTabs } from '@/components/dashboard/SectionTabs'

const TABS = [
  { path: '/billing', label: 'Billing' },
  { path: '/settings', label: 'Settings' },
  { path: '/history', label: 'History' },
]

/**
 * One client, for the operator: its billing, its own switches (features, status) and the history
 * of what operators changed about it. Each page checks the operator itself (layouts don't re-run
 * on client navigation); this one does too, before it reads anything.
 */
export default async function ClientLayout({ children, params }: LayoutProps<'/ops/clients/[slug]'>) {
  const { slug } = await params
  await requireOperator(`/ops/clients/${slug}`)
  const business = await maybeOne(createAdminClient().from('businesses').select('name, slug').eq('slug', slug).maybeSingle(), 'client section')
  if (!business) notFound()
  return (
    <>
      <PageHeader title={business.name} description={business.slug} />
      <p className="-mt-4 mb-6 text-sm">
        <NavLink href="/ops" className="font-semibold text-accent-dark hover:text-primary">← Clients</NavLink>
      </p>
      <NavigationScope>
        <SectionTabs base={`/ops/clients/${business.slug}`} label={business.name} tabs={TABS} className="mb-6" />
        <SectionContent>{children}</SectionContent>
      </NavigationScope>
    </>
  )
}
