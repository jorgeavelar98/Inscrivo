import { notFound } from 'next/navigation'
import { getBusinessContext } from '@/lib/auth/access'
import { getBookingOffers } from '@/lib/booking/dashboard'
import { meetsNeed } from '@/lib/booking/offers'
import { getMessages } from '@/lib/i18n/server'
import { fmt } from '@/lib/i18n/locale'
import PageHeader from '@/components/ui/PageHeader'
import { NavigationScope } from '@/components/ui/navigation'
import { SectionContent } from '@/components/dashboard/SectionTabs'
import { PaymentsTabs } from './PaymentsTabs'

/** Payments: the Stripe account, and the history of card payments and refunds. Each page guards itself too. */
export default async function PaymentsLayout({ children, params }: LayoutProps<'/app/[biz]/payments'>) {
  const { biz } = await params
  const { business, db, can } = await getBusinessContext(biz, '/payments')
  if (!can('payments:manage') || !business.entitlements.deposits || !meetsNeed('bookingRules', await getBookingOffers(db, business.id))) notFound()
  const m = await getMessages()
  return (
    <>
      <PageHeader title={m.payments.title} description={fmt(m.payments.description, { business: business.name })} />
      <NavigationScope>
        <PaymentsTabs slug={business.slug} />
        <SectionContent>{children}</SectionContent>
      </NavigationScope>
    </>
  )
}
