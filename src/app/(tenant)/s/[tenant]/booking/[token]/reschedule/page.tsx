import type { Metadata } from 'next'
import { notFound, redirect } from 'next/navigation'
import { getTenantPage } from '@/lib/tenant/page'
import { loadBookingByToken } from '@/lib/booking/public'
import { customerRow, customerRules } from '@/lib/booking/customer'
import { planCustomerAction } from '@/lib/booking/manage'
import { loadMoveSetup } from '@/lib/booking/move'
import { fmt } from '@/lib/i18n/locale'
import { RescheduleFlow } from '@/components/site/booking/RescheduleFlow'
import { SiteButtonLink } from '@/components/site/primitives'

export async function generateMetadata({ params }: PageProps<'/s/[tenant]/booking/[token]/reschedule'>): Promise<Metadata> {
  const { m } = await getTenantPage((await params).tenant)
  return { title: m.manage.changeTimeTitle, robots: { index: false, follow: false } }
}

/** Moving an appointment from its manage link. Anything it can't do goes back to the booking's page. */
export default async function ReschedulePage({ params }: PageProps<'/s/[tenant]/booking/[token]/reschedule'>) {
  const { tenant, token } = await params
  const { business, m } = await getTenantPage(tenant)
  const booking = await loadBookingByToken(business.id, token)
  if (!booking) notFound()
  const back = `/booking/${token}`
  const planned = planCustomerAction(customerRow(booking), 'reschedule', customerRules(business.bookingSettings))
  if (!planned.ok) redirect(back)
  const setup = await loadMoveSetup(business, booking.id)
  if (!setup) redirect(back)
  return (
    <div className="mx-auto w-full max-w-xl px-4 py-12 sm:px-6">
      {setup.own || setup.anyone ? (
        <RescheduleFlow
          businessId={business.id}
          bookingKey={{ token }}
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
