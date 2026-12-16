import { redirect } from 'next/navigation'
import { resolveTenant } from '@/lib/tenant/resolve'
import { accountBooking } from '@/lib/booking/customer'
import { issueManageToken } from '@/lib/booking/links'
import { cardPayable } from '@/lib/payments/owed'
import { cardDepositsAvailable } from '@/lib/payments/deposit'

/**
 * "Pay deposit" from /account. The pay page works from a booking's link, so the signed-in
 * customer gets a new link to their own booking (only its hash is stored) and goes there. Only
 * while something can be paid by card: a stale tap goes back to the booking's page.
 */
export async function GET(_request: Request, { params }: RouteContext<'/s/[tenant]/account/[reference]/pay'>) {
  const { tenant, reference } = await params
  const lookup = await resolveTenant(tenant)
  if (!lookup.found) return new Response('Not found', { status: 404 })
  const { business } = lookup
  const booking = await accountBooking(business, reference)
  if (!booking) redirect('/account')
  const owed = cardPayable({ status: booking.status, payment: booking.payment, endsAt: booking.endsAt, isEstimate: booking.pricing.isEstimate }, await cardDepositsAvailable(business))
  if (!owed) redirect(`/account/${booking.reference}`)
  const token = await issueManageToken(business.id, booking.id, 'account')
  redirect(`/booking/${token}/pay`)
}
