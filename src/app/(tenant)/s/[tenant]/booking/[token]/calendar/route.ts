import { resolveTenant } from '@/lib/tenant/resolve'
import { loadBookingByToken } from '@/lib/booking/public'
import { buildIcs } from '@/lib/ics'
import { tenantUrl, PLATFORM } from '@/lib/brand'
import { formatAddress } from '@/lib/site/schema'

/** "Add to calendar": the booking as an .ics file (no extension in the path: the proxy skips paths with one). */
export async function GET(_request: Request, { params }: RouteContext<'/s/[tenant]/booking/[token]/calendar'>) {
  const { tenant, token } = await params
  const lookup = await resolveTenant(tenant)
  if (!lookup.found) return new Response('Not found', { status: 404 })
  const { business, primaryDomain } = lookup
  const booking = await loadBookingByToken(business.id, token)
  // Orders get calendar files with reminders (Phase 6)
  if (!booking || booking.type !== 'appointment') return new Response('Not found', { status: 404 })
  const ics = buildIcs(
    [
      {
        uid: `${booking.id}@${PLATFORM.rootDomain}`,
        start: new Date(booking.startsAt),
        end: new Date(booking.endsAt),
        summary: `${booking.serviceName} · ${business.name}`,
        description: [booking.options.join(', '), booking.reference].filter(Boolean).join('\n'),
        location: formatAddress(business.address) || undefined,
        url: tenantUrl(business.slug, `/booking/${token}`, primaryDomain),
        status: ['canceled', 'declined', 'expired'].includes(booking.status) ? 'CANCELLED' : booking.status === 'confirmed' ? 'CONFIRMED' : 'TENTATIVE',
        updatedAt: new Date(booking.updatedAt),
      },
    ],
    { name: business.name },
  )
  return new Response(ics, {
    headers: {
      'content-type': 'text/calendar; charset=utf-8',
      'content-disposition': `attachment; filename="${booking.reference}.ics"`,
      'cache-control': 'private, no-store',
    },
  })
}
