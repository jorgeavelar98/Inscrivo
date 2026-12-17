import { getFeatureContext } from '@/lib/auth/access'
import { getBusinessDomains } from '@/lib/domains/data'
import { getMessages } from '@/lib/i18n/server'
import { DomainsEditor } from './DomainsEditor'

export async function generateMetadata() {
  const m = await getMessages()
  return { title: `${m.websiteDomains.title} · ${m.website.title}` }
}

export default async function DomainsPage({ params }: PageProps<'/app/[biz]/website/domains'>) {
  const { biz } = await params
  const { business, db, allows } = await getFeatureContext(biz, '/website/domains', 'domains')
  // The address and its rename are for every plan; bringing a domain is the `customDomain` feature
  const domains = (await allows('customDomain')) ? await getBusinessDomains(db, business.id) : null
  return <DomainsEditor businessId={business.id} slug={business.slug} domains={domains} />
}
