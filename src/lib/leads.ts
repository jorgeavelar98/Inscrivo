/**
 * Lead types, vocabulary and URL filters for the operator Leads page (/operator/leads). Safe to
 * import from client and server code; the database queries live in leads-server.ts.
 *
 * inscrivo.leads is defined and filled by the InscrivoSites repo (supabase/migrations/015_leads.sql,
 * scripts/lib/lead-store.ts). Keep LEAD_STATUSES and LEAD_WEBSITE_TYPES in sync with the CHECK
 * constraints there. Categories are deliberately not listed here: they come from the data
 * (inscrivo.lead_facets), so a new category added in InscrivoSites shows up with no change.
 */

export const LEAD_STATUSES = ['new', 'contacted', 'interested', 'not_interested', 'do_not_contact', 'converted'] as const
export type LeadStatus = (typeof LEAD_STATUSES)[number]

export const LEAD_STATUS_LABELS: Record<LeadStatus, string> = {
  new: 'New',
  contacted: 'Contacted',
  interested: 'Interested',
  not_interested: 'Not interested',
  do_not_contact: 'Do not contact',
  converted: 'Converted',
}

export function leadStatusBadgeClass(status: LeadStatus): string {
  switch (status) {
    case 'new': return 'bg-blue-100 text-blue-800'
    case 'contacted': return 'bg-yellow-100 text-yellow-800'
    case 'interested': return 'bg-purple-100 text-purple-800'
    case 'not_interested': return 'bg-gray-100 text-gray-700'
    case 'do_not_contact': return 'bg-red-100 text-red-800'
    case 'converted': return 'bg-green-100 text-green-800'
  }
}

export const LEAD_WEBSITE_TYPES = ['instagram', 'facebook', 'listing', 'no-website', 'broken'] as const
export type LeadWebsiteType = (typeof LEAD_WEBSITE_TYPES)[number]

export const WEBSITE_TYPE_LABELS: Record<LeadWebsiteType, string> = {
  instagram: 'Instagram',
  facebook: 'Facebook',
  listing: 'Listing page',
  'no-website': 'No website',
  broken: 'Broken site',
}

/** "beauty" → "Beauty", "home-services" → "Home services". */
export function categoryLabel(slug: string): string {
  const words = slug.replace(/[-_]+/g, ' ')
  return words.charAt(0).toUpperCase() + words.slice(1)
}

/** A row on the Leads page: what inscrivo.leads holds, plus the client it became (if any). */
export interface LeadRow {
  place_id: string
  category: string
  name: string
  address: string
  city: string
  state: string
  phone: string | null
  website_uri: string | null
  website_type: LeadWebsiteType
  rating: number | null
  review_count: number | null
  first_seen_at: string
  status: LeadStatus
  assigned_to: string | null
  notes: string | null
  next_follow_up: string | null
  client: { slug: string; name: string } | null
}

/** The columns the Leads page may change. Everything else on a lead belongs to the research scripts. */
export interface LeadPatch {
  status?: LeadStatus
  assigned_to?: string | null
  notes?: string | null
  next_follow_up?: string | null
}

// ─── Dates ────────────────────────────────────────────────────────────────────
// (The operators' time zone and "today" live in '@/lib/format', shared by all operator pages.)

/** True for a real calendar date written YYYY-MM-DD (so "2026-02-30" is rejected). */
export function isDateOnly(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value)
}

// ─── URL filters ──────────────────────────────────────────────────────────────

export const LEAD_SORTS = ['reviews', 'follow_up', 'newest'] as const
export type LeadSort = (typeof LEAD_SORTS)[number]

export const LEAD_SORT_LABELS: Record<LeadSort, string> = {
  reviews: 'Most reviews',
  follow_up: 'Follow-up date',
  newest: 'Newest first',
}

/** The assignee filter value for leads nobody has taken. */
export const UNASSIGNED = 'unassigned'

export const LEADS_PAGE_SIZE = 50

/** Everything the Leads page filters on. It lives in the URL, so a filtered view can be bookmarked or shared. */
export interface LeadFilters {
  status: LeadStatus | null
  category: string | null
  /** "City, ST" — see formatLocation() */
  location: string | null
  /** An assignee name, or UNASSIGNED */
  assignee: string | null
  q: string
  /** Only leads whose follow-up date is today or earlier */
  due: boolean
  sort: LeadSort
  page: number
}

export const DEFAULT_LEAD_FILTERS: LeadFilters = {
  status: null,
  category: null,
  location: null,
  assignee: null,
  q: '',
  due: false,
  sort: 'reviews',
  page: 1,
}

export function formatLocation(city: string, state: string): string {
  return `${city}, ${state}`
}

/** Splits "City, ST" back into its parts, or null if it isn't in that form. */
export function parseLocation(location: string): { city: string; state: string } | null {
  const i = location.lastIndexOf(', ')
  if (i <= 0) return null
  return { city: location.slice(0, i), state: location.slice(i + 2) }
}

type SearchParams = { [key: string]: string | string[] | undefined }

function first(value: string | string[] | undefined): string {
  const v = Array.isArray(value) ? value[0] : value
  return (v ?? '').trim().slice(0, 100)
}

function isOneOf<T extends string>(list: readonly T[], value: string): value is T {
  return (list as readonly string[]).includes(value)
}

/** Reads the filters from page searchParams. Unknown or malformed values fall back to the defaults. */
export function parseLeadFilters(params: SearchParams): LeadFilters {
  const status = first(params.status)
  const sort = first(params.sort)
  const page = Number(first(params.page))
  const location = first(params.location)
  return {
    status: isOneOf(LEAD_STATUSES, status) ? status : null,
    category: first(params.category) || null,
    location: location && parseLocation(location) ? location : null,
    assignee: first(params.assignee) || null,
    q: first(params.q),
    due: first(params.due) === '1',
    sort: isOneOf(LEAD_SORTS, sort) ? sort : DEFAULT_LEAD_FILTERS.sort,
    page: Number.isInteger(page) && page > 1 ? page : 1,
  }
}

/** The inverse of parseLeadFilters: a query string with the defaults left out. */
export function toLeadsQueryString(filters: LeadFilters): string {
  const params = new URLSearchParams()
  if (filters.status) params.set('status', filters.status)
  if (filters.category) params.set('category', filters.category)
  if (filters.location) params.set('location', filters.location)
  if (filters.assignee) params.set('assignee', filters.assignee)
  if (filters.q) params.set('q', filters.q)
  if (filters.due) params.set('due', '1')
  if (filters.sort !== DEFAULT_LEAD_FILTERS.sort) params.set('sort', filters.sort)
  if (filters.page > 1) params.set('page', String(filters.page))
  const qs = params.toString()
  return qs ? `?${qs}` : ''
}

// ─── Onboarding ───────────────────────────────────────────────────────────────

/** A starting slug from a business name: "Taquería Los Pericos" → "taqueria-los-pericos". */
export function suggestSlug(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

/**
 * The InscrivoSites command that turns a lead into a client (run from that repo). Onboarding stays
 * a CLI step — it needs the Google Places key, Storage and a slug decision — so the page copies it.
 *
 * Onboarding builds one of two kinds of site: restaurant (its default) or services, which covers
 * every other business (salons, trades…) and infers the industry from Google's place types. So
 * only the restaurant category leaves the flag off.
 */
export function onboardCommand(lead: Pick<LeadRow, 'place_id' | 'name' | 'category'>): string {
  const businessType = lead.category === 'restaurant' ? '' : ' --business-type services'
  return `npx tsx scripts/onboard-client.ts --place-id ${lead.place_id} --slug ${suggestSlug(lead.name)}${businessType}`
}
