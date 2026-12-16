import { loadFeed, feedFile } from '@/lib/calendar/data'

/**
 * A business's (or a staff member's) bookings as a subscribed calendar: /api/calendar/<token>.ics.
 * The token is the only key, so anything but a live feed's token answers 404 the same way.
 */
export async function GET(_request: Request, { params }: RouteContext<'/api/calendar/[file]'>) {
  const { file } = await params
  const token = /^([A-Za-z0-9_-]{43})\.ics$/.exec(file)?.[1]
  const feed = token ? await loadFeed(token) : null
  if (!feed) return new Response('Not found', { status: 404, headers: { 'cache-control': 'no-store' } })
  return new Response(await feedFile(feed), {
    headers: {
      'content-type': 'text/calendar; charset=utf-8',
      'content-disposition': 'inline; filename="bookings.ics"',
      // Calendar apps poll; a few minutes of caching is plenty, and only the app's own
      'cache-control': 'private, max-age=300',
    },
  })
}
