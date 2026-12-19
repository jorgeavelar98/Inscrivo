import { permanentRedirect } from 'next/navigation'

/** The billing page moved into the client's own section (/ops/clients/<slug>/billing, Phase 9). */
export default async function OldBillingPage({ params }: PageProps<'/ops/billing/[slug]'>) {
  const { slug } = await params
  permanentRedirect(`/ops/clients/${encodeURIComponent(slug)}/billing`)
}
