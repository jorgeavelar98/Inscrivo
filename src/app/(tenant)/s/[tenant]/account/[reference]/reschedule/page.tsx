import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { getTenantPage } from '@/lib/tenant/page'
import { accountBooking, customerRow, customerRules } from '@/lib/booking/customer'
import { planCustomerAction } from '@/lib/booking/manage'
import { loadMoveSetup } from '@/lib/booking/move'
import { fmt } from '@/lib/i18n/locale'
import { RescheduleFlow } from '@/components/site/booking/RescheduleFlow'
import { SiteButtonLink } from '@/components/site/primitives'

export async function generateMetadata({ params }: PageProps<'/s/[tenant]/account/[reference]/reschedule'>): Promise<Metadata> {
  const { m } = await getTenantPage((await params).tenant)
  return { title: m.manage.changeTimeTitle, robots: { index: false, follow: false } }
}

/** Moving one of the signed-in customer's appointments. Anything it can't do goes back to its page. */
export default async function AccountReschedulePage({ params }: PageProps<'/s/[tenant]/account/[reference]/reschedule'>) {
  const { tenant, reference } = await params
  const { business, m } = await getTenantPage(tenant)
  const booking = await accountBooking(business, reference)
  if (!booking) redirect('/account')
  const back = `/account/${booking.reference}`
  const planned = planCustomerAction(customerRow(booking), 'reschedule', customerRules(business.bookingSettings))
  if (!planned.ok) redirect(back)
  const setup = await loadMoveSetup(business, booking.id)
  if (!setup) redirect(back)
  return (
    <div className="mx-auto w-full max-w-xl px-4 py-12 sm:px-6">
      {setup.own || setup.anyone ? (
        <RescheduleFlow
          businessId={business.id}
          bookingKey={{ reference: booking.reference }}
          version={booking.version}
          window={{ today: setup.today, lastDay: setup.lastDay, timezone: business.timezone }}
          current={booking.startsAt}
          own={setup.own?.name ?? null}
          canAnyone={Boolean(setup.anyone)}
          backHref={back}
        />
      ) : (
        <>
          <h1 className="font-heading text-3xl font-bold">{m.manage.changeTimeTitle}</h1>
          <p className="mt-4 text-site-muted">{fmt(m.manage.noMove, { business: business.name })}</p>
          <SiteButtonLink href={back} variant="outline" className="mt-6">{m.manage.back}</SiteButtonLink>
        </>
      )}
    </div>
  )
}
