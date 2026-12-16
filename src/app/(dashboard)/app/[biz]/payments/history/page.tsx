import { notFound } from 'next/navigation'
import { getBusinessContext } from '@/lib/auth/access'
import { getBookingOffers } from '@/lib/booking/dashboard'
import { meetsNeed } from '@/lib/booking/offers'
import { getMessages } from '@/lib/i18n/server'
import { getStripe } from '@/lib/payments/stripe'
import { HISTORY_FILTERS, listPaymentHistory, type HistoryFilter } from '@/lib/payments/history'
import { Alert } from '@/components/ui/Alert'
import { HistoryView } from './HistoryView'

export async function generateMetadata() {
  const m = await getMessages()
  return { title: `${m.payments.tabHistory} · ${m.nav.payments}` }
}

export default async function PaymentHistoryPage({ params, searchParams }: PageProps<'/app/[biz]/payments/history'>) {
  const [{ biz }, query] = await Promise.all([params, searchParams])
  const { business, db, can } = await getBusinessContext(biz, '/payments/history')
  if (!can('payments:manage') || !business.entitlements.deposits || !meetsNeed('bookingRules', await getBookingOffers(db, business.id))) notFound()
  const m = await getMessages()
  const handle = getStripe()
  if (!handle) return <Alert tone="warning">{m.payments.notConfigured}</Alert>
  const filter: HistoryFilter = HISTORY_FILTERS.find((f) => f === query.filter) ?? 'all'
  const entries = await listPaymentHistory(db, business.id, handle.config.livemode, filter)
  return <HistoryView filter={filter} entries={entries} timezone={business.timezone} livemode={handle.config.livemode} />
}
