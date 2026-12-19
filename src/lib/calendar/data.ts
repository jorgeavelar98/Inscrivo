import 'server-only'
import { isLocked } from '@/lib/billing/lock'
import { appUrl, PLATFORM } from '@/lib/brand'
import { loadBusiness } from '@/lib/businesses/load'
import type { Business } from '@/lib/businesses/model'
import { messages } from '@/lib/i18n/messages'
import { buildIcs } from '@/lib/ics'
import { createAdminClient } from '@/lib/supabase/admin'
import type { Db } from '@/lib/supabase/types'
import { hashToken, isWellFormedToken } from '@/lib/tokens'
import { localDateOf } from '@/lib/time'
import { readSnapshotLines } from '@/lib/booking/prep'
import type { BookingStatus, BookingType } from '@/lib/booking/status'
import { FEED_DAYS_AHEAD, FEED_DAYS_BACK, FEED_STATUSES, feedEvents, type FeedRow } from './feed'

/**
 * Calendar feeds: a secret URL per business (every booking and order) or per staff member (their
 * bookings), made and reset in Settings → Calendar. Only the token's hash is stored, so a URL is
 * shown once; resetting it gives a new one and the old one stops working.
 */

/** How often calendar apps are asked to fetch the feed again (Google decides on its own) */
const REFRESH_MINUTES = 15
/** last_fetched_at is written at most this often, so polling doesn't write on every fetch */
const FETCH_MARK_MS = 60 * 60_000
const MAX_EVENTS = 2000

export interface LiveFeed {
  id: string
  business: Business
  staff: { id: string; name: string } | null
  lastFetchedAt: string | null
}

export function feedUrl(token: string): string {
  return appUrl(`/api/calendar/${token}.ics`)
}

/** The live feed behind a token, or null (unknown, reset, turned off, or its business suspended or locked) */
export async function loadFeed(token: string): Promise<LiveFeed | null> {
  if (!isWellFormedToken(token)) return null
  const db = createAdminClient()
  const { data, error } = await db.from('calendar_feeds').select('id, business_id, staff_id, last_fetched_at').eq('token_hash', hashToken(token)).is('revoked_at', null).maybeSingle()
  if (error) throw new Error(`load feed: ${error.message}`)
  if (!data) return null
  const business = await loadBusiness(data.business_id)
  // A locked business (unpaid subscription) shows no feed either, as when suspended, nor one whose
  // plan or override takes booking away
  if (!business || business.status === 'suspended' || isLocked(business.billing) || !business.grants.booking) return null
  let staff: LiveFeed['staff'] = null
  if (data.staff_id) {
    const { data: s } = await db.from('staff').select('id, name, is_active').eq('id', data.staff_id).eq('business_id', business.id).maybeSingle()
    // A staff member who left: their feed stops
    if (!s?.is_active) return null
    staff = { id: s.id, name: s.name }
  }
  return { id: data.id, business, staff, lastFetchedAt: data.last_fetched_at }
}

/** The feed's .ics: bookings from a month back to a year ahead, in the business's language */
export async function feedFile(feed: LiveFeed, now = new Date()): Promise<string> {
  const db = createAdminClient()
  const { business } = feed
  let query = db
    .from('bookings')
    .select('id, type, status, reference, starts_at, ends_at, version, updated_at, items_snapshot, customers(name), staff(name)')
    .eq('business_id', business.id)
    .in('status', [...FEED_STATUSES])
    .gte('starts_at', new Date(now.getTime() - FEED_DAYS_BACK * 86_400_000).toISOString())
    .lte('starts_at', new Date(now.getTime() + FEED_DAYS_AHEAD * 86_400_000).toISOString())
    .order('starts_at', { ascending: true })
    .limit(MAX_EVENTS)
  if (feed.staff) query = query.eq('staff_id', feed.staff.id)
  const [{ data, error }, staffCount] = await Promise.all([
    query,
    db.from('staff').select('id', { count: 'exact', head: true }).eq('business_id', business.id).eq('is_active', true),
  ])
  if (error) throw new Error(`load feed bookings: ${error.message}`)
  const rows: FeedRow[] = (data ?? []).flatMap((r) => {
    if (!r.starts_at || !r.ends_at) return []
    return [{
      id: r.id,
      type: r.type as BookingType,
      status: r.status as BookingStatus,
      reference: r.reference,
      startsAt: r.starts_at,
      endsAt: r.ends_at,
      version: r.version,
      updatedAt: r.updated_at,
      customerName: (r.customers as { name: string } | null)?.name ?? null,
      staffName: (r.staff as { name: string } | null)?.name ?? null,
      lines: readSnapshotLines(r.items_snapshot).map((l) => ({ name: l.name, quantity: l.quantity, options: l.options })),
    }]
  })
  const m = messages[business.locale]
  const events = feedEvents(rows, {
    scope: feed.staff ? 'staff' : 'business',
    staffCount: staffCount.count ?? 0,
    labels: m.calendarFeed,
    uidDomain: PLATFORM.rootDomain,
    dashboardUrl: (r) => appUrl(`/${business.slug}/${r.type === 'preorder' ? 'orders' : 'bookings'}?date=${localDateOf(new Date(r.startsAt), business.timezone)}`),
  })
  if (!feed.lastFetchedAt || now.getTime() - new Date(feed.lastFetchedAt).getTime() > FETCH_MARK_MS) {
    const { error: markError } = await db.from('calendar_feeds').update({ last_fetched_at: now.toISOString() }).eq('id', feed.id)
    if (markError) console.error('[calendar] mark fetched:', markError.message)
  }
  // A solo business's only "staff" row is the owner, sometimes named after the business itself
  // (onboarding gives every business one); don't repeat the name back to itself in the title.
  const staffSuffix = feed.staff && feed.staff.name !== business.name ? ` · ${feed.staff.name}` : ''
  return buildIcs(events, { name: `${business.name}${staffSuffix}`, refreshMinutes: REFRESH_MINUTES })
}

export interface FeedSummary {
  id: string
  staffId: string | null
  createdAt: string
  lastFetchedAt: string | null
}

/** The business's live feeds, for Settings → Calendar (read with the member's own client) */
export async function liveFeeds(db: Db, businessId: string): Promise<FeedSummary[]> {
  const { data, error } = await db.from('calendar_feeds').select('id, staff_id, created_at, last_fetched_at').eq('business_id', businessId).is('revoked_at', null)
  if (error) throw new Error(`load feeds: ${error.message}`)
  return (data ?? []).map((f) => ({ id: f.id, staffId: f.staff_id, createdAt: f.created_at, lastFetchedAt: f.last_fetched_at }))
}
