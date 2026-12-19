// Server only: uses the service-role Supabase client. Client code imports '@/lib/leads' instead.
import { leadAssignees } from '@/lib/platform/settings'
import { createOperatorClient } from '@/lib/supabase-admin'
import { createAdminClient } from '@/lib/supabase/admin'
import { todayForOperators } from '@/lib/format'
import {
  LEAD_STATUSES,
  LEADS_PAGE_SIZE,
  UNASSIGNED,
  formatLocation,
  parseLocation,
  type LeadFilters,
  type LeadRow,
  type LeadStatus,
} from '@/lib/leads'

/** The columns the Leads page shows. business_id is resolved to the business it became in getLeadsPage. */
const LEAD_COLUMNS =
  'place_id, category, name, address, city, state, phone, website_uri, website_type, rating, review_count, first_seen_at, status, assigned_to, notes, next_follow_up, business_id'

type OperatorClient = ReturnType<typeof createOperatorClient>

/**
 * Starts a query on inscrivo.leads. `columns` is a plain string so the row and count queries share
 * one builder type for applyLeadFilters (results are cast to LeadRow rather than type-parsed).
 */
function selectLeads(supabase: OperatorClient, columns: string, options?: { count: 'exact'; head?: boolean }) {
  return supabase.from('leads').select(columns, options)
}
type LeadsQuery = ReturnType<typeof selectLeads>

/** A value as a quoted PostgREST filter literal, so commas, parentheses and dots in it are just text. */
function quoteFilterValue(value: string): string {
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
}

/**
 * Applies the page's filters to a leads query — the one place filter logic lives, so the row list
 * and the status counts can never disagree. `skipStatus` is for the per-status counts.
 */
function applyLeadFilters(
  query: LeadsQuery,
  filters: LeadFilters,
  { skipStatus = false }: { skipStatus?: boolean } = {},
): LeadsQuery {
  let q = query
  if (filters.status.length > 0 && !skipStatus) q = q.in('status', filters.status)
  if (filters.category.length > 0) q = q.in('category', filters.category)
  const locations = filters.location.flatMap((l) => parseLocation(l) ?? [])
  if (locations.length > 0) {
    // A lead matches if its city and state are any one of the chosen pairs. Values are quoted
    // because a city can contain characters that are syntax in a PostgREST or() filter.
    q = q.or(locations.map((l) => `and(city.eq.${quoteFilterValue(l.city)},state.eq.${quoteFilterValue(l.state)})`).join(','))
  }
  if (filters.assignee === UNASSIGNED) q = q.is('assigned_to', null)
  else if (filters.assignee) q = q.eq('assigned_to', filters.assignee)
  if (filters.due) q = q.lte('next_follow_up', todayForOperators())
  // Characters that are syntax in a PostgREST or() filter or a LIKE pattern are dropped, so typed
  // text can only ever be a search term
  const search = filters.q.replace(/[,()"*%_\\]/g, ' ').trim()
  if (search) q = q.or(`name.ilike.*${search}*,city.ilike.*${search}*,phone.ilike.*${search}*`)
  return q
}

export type LeadsPage = { rows: LeadRow[]; total: number } | { outOfRange: true }

/** One page of leads for the given filters, plus how many match in total. */
export async function getLeadsPage(filters: LeadFilters): Promise<LeadsPage> {
  const supabase = createOperatorClient()
  const from = (filters.page - 1) * LEADS_PAGE_SIZE

  let query = applyLeadFilters(selectLeads(supabase, LEAD_COLUMNS, { count: 'exact' }), filters)
  if (filters.sort === 'follow_up') {
    query = query.order('next_follow_up', { ascending: true, nullsFirst: false }).order('review_count', { ascending: false, nullsFirst: false })
  } else if (filters.sort === 'newest') {
    query = query.order('first_seen_at', { ascending: false })
  } else {
    query = query.order('review_count', { ascending: false, nullsFirst: false })
  }
  // place_id last keeps the order stable between pages when the sort column ties
  const { data, count, error } = await query.order('place_id').range(from, from + LEADS_PAGE_SIZE - 1)

  // PGRST103: the page is past the last result (e.g. a bookmarked page 4 after leads were filtered away)
  if (error?.code === 'PGRST103') return { outOfRange: true }
  if (error) throw new Error(`Failed to load leads: ${error.message}`)
  const leads = (data ?? []) as unknown as (Omit<LeadRow, 'client'> & { business_id: string | null })[]

  // inscrivo.leads can't embed public.businesses (different schema), so look the businesses up separately
  const ids = Array.from(new Set(leads.map((l) => l.business_id).filter((id): id is string => !!id)))
  const names = new Map<string, { slug: string; name: string }>()
  if (ids.length > 0) {
    const { data: businesses, error: bizError } = await createAdminClient().from('businesses').select('id, slug, name').in('id', ids)
    if (bizError) throw new Error(`Failed to load businesses for leads: ${bizError.message}`)
    for (const b of businesses ?? []) names.set(b.id, { slug: b.slug, name: b.name })
  }

  const rows = leads.map(({ business_id, ...lead }) => ({ ...lead, client: (business_id && names.get(business_id)) || null }))
  return { rows, total: count ?? 0 }
}

/** How many leads have each status, under every filter except the status one. */
export async function getStatusCounts(filters: LeadFilters): Promise<Record<LeadStatus, number>> {
  const supabase = createOperatorClient()
  const results = await Promise.all(
    LEAD_STATUSES.map(async (status) => {
      const { count, error } = await applyLeadFilters(
        selectLeads(supabase, 'place_id', { count: 'exact', head: true }),
        filters,
        { skipStatus: true },
      ).eq('status', status)
      if (error) throw new Error(`Failed to count leads: ${error.message}`)
      return [status, count ?? 0] as const
    }),
  )
  return Object.fromEntries(results) as Record<LeadStatus, number>
}

/** How many leads have a follow-up due today or earlier, under every filter except the status one. */
export async function getFollowUpsDueCount(filters: LeadFilters): Promise<number> {
  const { count, error } = await applyLeadFilters(
    selectLeads(createOperatorClient(), 'place_id', { count: 'exact', head: true }),
    { ...filters, due: true },
    { skipStatus: true },
  )
  if (error) throw new Error(`Failed to count follow-ups due: ${error.message}`)
  return count ?? 0
}

export interface LeadFacets {
  categories: string[]
  /** "City, ST" */
  locations: string[]
  /** Names leads are currently assigned to (may include people no longer among the assignees) */
  assignees: string[]
}

/**
 * The filter dropdown options, from the inscrivo.lead_facets() function (InscrivoSites migration 017).
 * It returns one small jsonb value sized by the distinct values, so no option is lost to the
 * 1000-row response cap. If the function is missing or fails, the page still works, just without
 * dropdown options.
 */
export async function getLeadFacets(): Promise<LeadFacets> {
  const { data, error } = await createOperatorClient().rpc('lead_facets')
  if (error || !data) {
    console.warn(`[leads] Could not load filter options from lead_facets(): ${error?.message ?? 'no data'}`)
    return { categories: [], locations: [], assignees: [] }
  }

  const facets = data as { categories: string[]; locations: { city: string; state: string }[]; assignees: string[] }
  const sorted = (values: string[]) => [...values].sort((a, b) => a.localeCompare(b))
  return {
    categories: sorted(facets.categories),
    // A Set so a location can never be listed twice, whatever the database function returns
    locations: sorted(Array.from(new Set(facets.locations.map((l) => formatLocation(l.city, l.state))))),
    assignees: sorted(facets.assignees),
  }
}

let warnedNoAssignees = false

/**
 * The people leads can be assigned to: the list set in /ops (Settings), else OPERATOR_ASSIGNEES,
 * so no names live in code. Empty when neither is set: the page then hides assignment rather than
 * failing. Read past the cache by the route that checks an assignment.
 */
export async function getAssignees(o?: { fresh?: boolean }): Promise<string[]> {
  const names = await leadAssignees(o)
  if (names.length === 0 && !warnedNoAssignees) {
    console.warn('[leads] No lead assignees are set — assignment is hidden. Add names in /ops → Settings.')
    warnedNoAssignees = true
  }
  return names
}
