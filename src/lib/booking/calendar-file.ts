import 'server-only'
import { buildIcs } from '@/lib/ics'
import { PLATFORM } from '@/lib/brand'
import type { Business } from '@/lib/businesses/model'
import { formatAddress } from '@/lib/site/schema'
import type { ManagedBooking } from './public'

/**
 * "Add to calendar": one appointment as an .ics file, from its manage link or the signed-in
 * customer's /account. `url` is the page it links back to. Null for orders (no file yet).
 */
export function bookingCalendarFile(business: Pick<Business, 'name' | 'address'>, booking: ManagedBooking, url: string): Response | null {
  if (booking.type !== 'appointment') return null
  const ics = buildIcs(
    [
      {
        uid: `${booking.id}@${PLATFORM.rootDomain}`,
        start: new Date(booking.startsAt),
        end: new Date(booking.endsAt),
        summary: `${booking.serviceName} · ${business.name}`,
        description: [booking.options.join(', '), booking.reference].filter(Boolean).join('\n'),
        location: formatAddress(business.address) || undefined,
        url,
        status: ['canceled', 'declined', 'expired'].includes(booking.status) ? 'CANCELLED' : booking.status === 'confirmed' ? 'CONFIRMED' : 'TENTATIVE',
        updatedAt: new Date(booking.updatedAt),
        sequence: booking.version,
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
