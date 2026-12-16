import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { getTenantPage } from '@/lib/tenant/page'
import { loadBookingByToken } from '@/lib/booking/public'
import { cardDepositsAvailable } from '@/lib/payments/deposit'
import { ManagedBookingView } from '@/components/site/booking/ManagedBookingView'
import { SiteLink } from '@/components/site/SiteLink'

export async function generateMetadata({ params }: PageProps<'/s/[tenant]/booking/[token]'>): Promise<Metadata> {
  const { tenant, token } = await params
  const { business, m } = await getTenantPage(tenant)
  const booking = await loadBookingByToken(business.id, token)
  return { title: booking?.type === 'preorder' ? m.order.orderTitle : m.book.bookingTitle, robots: { index: false, follow: false } }
}

/**
 * A booking's own page, reached from the confirmation screen and emails. The link alone lets the
 * customer pay what is owed, cancel or withdraw it, and change its time, by the business's rules.
 */
export default async function ManageBookingPage({ params, searchParams }: PageProps<'/s/[tenant]/booking/[token]'>) {
  const { tenant, token } = await params
  const query = await searchParams
  const { business, m, locale } = await getTenantPage(tenant)
  const booking = await loadBookingByToken(business.id, token)
  if (!booking) notFound()
  const self = `/booking/${token}`
  return (
    <>
      <ManagedBookingView
        business={business}
        m={m}
        locale={locale}
        booking={booking}
        bookingKey={{ token }}
        takingCards={await cardDepositsAvailable(business)}
        notice={typeof query.notice === 'string' ? query.notice : null}
        paths={{ self, pay: `${self}/pay`, calendar: `${self}/calendar`, reschedule: `${self}/reschedule` }}
      />
      {business.entitlements.booking && (
        <div className="mx-auto -mt-6 w-full max-w-xl px-4 pb-12 sm:px-6">
          <SiteLink href="/account" className="text-sm font-semibold text-brand">{m.account.seeAll}</SiteLink>
        </div>
      )}
    </>
  )
}
