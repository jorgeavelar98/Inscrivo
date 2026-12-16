import { resolveTenant } from '@/lib/tenant/resolve'
import { loadBookingByToken } from '@/lib/booking/public'
import { bookingCalendarFile } from '@/lib/booking/calendar-file'
import { tenantUrl } from '@/lib/brand'

/** "Add to calendar": the booking as an .ics file (no extension in the path: the proxy skips paths with one). */
export async function GET(_request: Request, { params }: RouteContext<'/s/[tenant]/booking/[token]/calendar'>) {
  const { tenant, token } = await params
  const lookup = await resolveTenant(tenant)
  if (!lookup.found) return new Response('Not found', { status: 404 })
  const { business, primaryDomain } = lookup
  const booking = await loadBookingByToken(business.id, token)
  const file = booking && bookingCalendarFile(business, booking, tenantUrl(business.slug, `/booking/${token}`, primaryDomain))
  return file ?? new Response('Not found', { status: 404 })
}
