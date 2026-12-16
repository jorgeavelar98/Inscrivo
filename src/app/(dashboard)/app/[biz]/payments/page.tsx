import { notFound } from 'next/navigation'
import { getBusinessContext } from '@/lib/auth/access'
import { getBookingOffers } from '@/lib/booking/dashboard'
import { meetsNeed } from '@/lib/booking/offers'
import { getMessages } from '@/lib/i18n/server'
import { getStripe, stripeErrorSummary } from '@/lib/payments/stripe'
import { getStripeAccount, needsSync, syncAccount } from '@/lib/payments/accounts'
import { Alert } from '@/components/ui/Alert'
import { PaymentsAccount } from './PaymentsAccount'

export async function generateMetadata() {
  const m = await getMessages()
  return { title: m.nav.payments }
}

export default async function PaymentsPage({ params, searchParams }: PageProps<'/app/[biz]/payments'>) {
  const [{ biz }, query] = await Promise.all([params, searchParams])
  const { business, db, can, via } = await getBusinessContext(biz, '/payments')
  const offers = await getBookingOffers(db, business.id)
  if (!can('payments:manage') || !business.entitlements.deposits || !meetsNeed('bookingRules', offers)) notFound()
  const m = await getMessages()

  const handle = getStripe()
  if (!handle) {
    return <Alert tone="warning">{m.payments.notConfigured}</Alert>
  }

  let account = await getStripeAccount(db, business.id, handle.config.livemode)
  const returned = query.stripe === 'return'
  // Back from Stripe, or not ready yet and not checked lately: ask Stripe now
  if (account && (returned || needsSync(account))) {
    try {
      await syncAccount(handle, account.accountId)
      account = await getStripeAccount(db, business.id, handle.config.livemode)
    } catch (error) {
      console.error('[payments] page sync failed:', stripeErrorSummary(error))
    }
  }

  return (
    <>
      <PaymentsAccount
        businessId={business.id}
        slug={business.slug}
        account={account}
        livemode={handle.config.livemode}
        cardOn={business.bookingSettings.payments.card}
        operator={via === 'operator'}
        notice={returned ? 'returned' : query.stripe === 'refresh' ? 'expired' : null}
      />
    </>
  )
}
