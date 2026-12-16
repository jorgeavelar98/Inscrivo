import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { getTenantPage } from '@/lib/tenant/page'
import { accountBooking } from '@/lib/booking/customer'
import { cardDepositsAvailable } from '@/lib/payments/deposit'
import { ManagedBookingView } from '@/components/site/booking/ManagedBookingView'
import { SiteLink } from '@/components/site/SiteLink'

export async function generateMetadata({ params }: PageProps<'/s/[tenant]/account/[reference]'>): Promise<Metadata> {
  const { m } = await getTenantPage((await params).tenant)
  return { title: m.book.bookingTitle, robots: { index: false, follow: false } }
}

/** One of the signed-in customer's bookings: the same view and actions as its manage link. */
export default async function AccountBookingPage({ params, searchParams }: PageProps<'/s/[tenant]/account/[reference]'>) {
  const { tenant, reference } = await params
  const query = await searchParams
  const { business, m, locale } = await getTenantPage(tenant)
  // Signed out, or not theirs: the list (which asks them to sign in)
  const booking = await accountBooking(business, reference)
  if (!booking) redirect('/account')
  const self = `/account/${booking.reference}`
  return (
    <>
      <div className="mx-auto w-full max-w-xl px-4 pt-8 sm:px-6">
        <SiteLink href="/account" className="text-sm font-semibold text-brand">← {m.account.all}</SiteLink>
      </div>
      <ManagedBookingView
        business={business}
        m={m}
        locale={locale}
        booking={booking}
        bookingKey={{ reference: booking.reference }}
        takingCards={await cardDepositsAvailable(business)}
        notice={typeof query.notice === 'string' ? query.notice : null}
        paths={{ self, pay: `${self}/pay`, calendar: `${self}/calendar`, reschedule: `${self}/reschedule` }}
      />
    </>
  )
}
