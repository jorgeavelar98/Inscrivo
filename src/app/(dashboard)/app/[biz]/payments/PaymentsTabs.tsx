'use client'

import { useMessages } from '@/lib/i18n/provider'
import { SectionTabs } from '@/components/dashboard/SectionTabs'

/** Sub-navigation of Payments. */
export function PaymentsTabs({ slug }: { slug: string }) {
  const m = useMessages()
  return (
    <SectionTabs
      base={`/${slug}/payments`}
      label={m.payments.title}
      tabs={[
        { path: '', label: m.payments.tabStripe },
        { path: '/history', label: m.payments.tabHistory },
      ]}
    />
  )
}
