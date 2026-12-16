import { resolveTenant } from '@/lib/tenant/resolve'
import { accountBooking } from '@/lib/booking/customer'
import { bookingCalendarFile } from '@/lib/booking/calendar-file'
import { tenantUrl } from '@/lib/brand'

/** "Add to calendar" from /account: the signed-in customer's own appointment as an .ics file. */
export async function GET(_request: Request, { params }: RouteContext<'/s/[tenant]/account/[reference]/calendar'>) {
  const { tenant, reference } = await params
  const lookup = await resolveTenant(tenant)
  if (!lookup.found) return new Response('Not found', { status: 404 })
  const { business, primaryDomain } = lookup
  const booking = await accountBooking(business, reference)
  const file = booking && bookingCalendarFile(business, booking, tenantUrl(business.slug, `/account/${booking.reference}`, primaryDomain))
  return file ?? new Response('Not found', { status: 404 })
}
