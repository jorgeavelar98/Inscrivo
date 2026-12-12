'use client'

import { useRef, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import {
  LEAD_SORTS,
  LEAD_SORT_LABELS,
  LEAD_STATUSES,
  LEAD_STATUS_LABELS,
  LEADS_PAGE_SIZE,
  UNASSIGNED,
  categoryLabel,
  toLeadsQueryString,
  type LeadFilters,
  type LeadRow as Lead,
  type LeadSort,
  type LeadStatus,
} from '@/lib/leads'
import DataTable from '../_components/DataTable'
import FilterPills from '../_components/FilterPills'
import LeadRow from './LeadRow'

const ALL = 'all'

const selectClass =
  'text-sm bg-white border border-gray-200 rounded px-2 py-1.5 text-gray-700 hover:border-gray-400 focus:outline-none focus:ring-1 focus:ring-blue-500'

export default function LeadsClient({
  leads,
  total,
  counts,
  filters,
  categories,
  locations,
  assigneeOptions,
  assignees,
  today,
}: {
  leads: Lead[]
  total: number
  counts: Record<LeadStatus, number>
  filters: LeadFilters
  categories: string[]
  locations: string[]
  /** Everyone leads can be filtered by */
  assigneeOptions: string[]
  /** Everyone leads can be assigned to (OPERATOR_ASSIGNEES); empty hides assignment */
  assignees: string[]
  /** YYYY-MM-DD in the operators' time zone, from the server so it matches the "due" filter */
  today: string
}) {
  const router = useRouter()
  const [isPending, startTransition] = useTransition()
  const [search, setSearch] = useState(filters.q)
  const searchTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  // Keep the search box in step with the URL when it changes from outside (Back/Forward), without
  // wiping text typed after a debounced search was sent: an echo of our own push is left alone
  const [pushedQ, setPushedQ] = useState(filters.q)
  const [seenQ, setSeenQ] = useState(filters.q)
  if (filters.q !== seenQ) {
    setSeenQ(filters.q)
    if (filters.q !== pushedQ) {
      setPushedQ(filters.q)
      setSearch(filters.q)
    }
  }

  /** Changes filters by navigating; any change except paging goes back to page 1. */
  function navigate(change: Partial<LeadFilters>) {
    // Text still waiting on the search debounce goes along with this change, rather than firing
    // afterwards with the old filters and undoing it
    clearTimeout(searchTimer.current)
    const next = { ...filters, q: search.trim(), page: 1, ...change }
    setPushedQ(next.q)
    startTransition(() => router.push(`/operator/leads${toLeadsQueryString(next)}`))
  }

  function handleSearchChange(value: string) {
    setSearch(value)
    clearTimeout(searchTimer.current)
    searchTimer.current = setTimeout(() => navigate({ q: value.trim() }), 300)
  }

  const showAssignees = assignees.length > 0
  const allCount = LEAD_STATUSES.reduce((sum, s) => sum + counts[s], 0)
  const pills = [
    { key: ALL, label: 'All', count: allCount },
    ...LEAD_STATUSES.map((s) => ({ key: s, label: LEAD_STATUS_LABELS[s], count: counts[s] })),
  ]

  const firstShown = total === 0 ? 0 : (filters.page - 1) * LEADS_PAGE_SIZE + 1
  const lastShown = Math.min(filters.page * LEADS_PAGE_SIZE, total)
  const hasFilters = toLeadsQueryString({ ...filters, page: 1, sort: 'reviews' }) !== ''

  const columns = [
    'Business',
    'Category',
    'Phone',
    'Website',
    'Rating',
    'Status',
    ...(showAssignees ? ['Assigned'] : []),
    'Follow-up',
    'Notes',
    'Onboard',
    'Found',
  ]

  return (
    <>
      <div className="mb-3">
        <FilterPills
          pills={pills}
          active={filters.status ?? ALL}
          onSelect={(key) => navigate({ status: key === ALL ? null : (key as LeadStatus) })}
        />
      </div>

      <div className="flex gap-2 mb-4 flex-wrap items-center">
        <input
          type="search"
          value={search}
          onChange={(e) => handleSearchChange(e.target.value)}
          placeholder="Search name, city, phone"
          className={`${selectClass} w-56`}
        />

        <select
          value={filters.category ?? ALL}
          onChange={(e) => navigate({ category: e.target.value === ALL ? null : e.target.value })}
          className={selectClass}
        >
          <option value={ALL}>All categories</option>
          {categories.map((c) => (
            <option key={c} value={c}>{categoryLabel(c)}</option>
          ))}
        </select>

        <select
          value={filters.location ?? ALL}
          onChange={(e) => navigate({ location: e.target.value === ALL ? null : e.target.value })}
          className={selectClass}
        >
          <option value={ALL}>All locations</option>
          {locations.map((l) => (
            <option key={l} value={l}>{l}</option>
          ))}
        </select>

        {assigneeOptions.length > 0 && (
          <select
            value={filters.assignee ?? ALL}
            onChange={(e) => navigate({ assignee: e.target.value === ALL ? null : e.target.value })}
            className={selectClass}
          >
            <option value={ALL}>Anyone</option>
            <option value={UNASSIGNED}>Unassigned</option>
            {assigneeOptions.map((a) => (
              <option key={a} value={a}>{a}</option>
            ))}
          </select>
        )}

        <label className="flex items-center gap-1.5 text-sm text-gray-700 bg-white border border-gray-200 rounded px-2 py-1.5 cursor-pointer hover:border-gray-400">
          <input type="checkbox" checked={filters.due} onChange={(e) => navigate({ due: e.target.checked })} />
          Follow-ups due
        </label>

        <select
          value={filters.sort}
          onChange={(e) => navigate({ sort: e.target.value as LeadSort })}
          className={selectClass}
        >
          {LEAD_SORTS.map((s) => (
            <option key={s} value={s}>{LEAD_SORT_LABELS[s]}</option>
          ))}
        </select>

        {hasFilters && (
          <button
            onClick={() => {
              setSearch('')
              navigate({ status: null, category: null, location: null, assignee: null, q: '', due: false })
            }}
            className="text-sm text-gray-500 hover:text-gray-900 underline"
          >
            Clear filters
          </button>
        )}
      </div>

      <DataTable
        columns={columns}
        rowCount={leads.length}
        emptyMessage={hasFilters ? 'No leads match these filters.' : 'No leads yet. Run find-leads in InscrivoSites to add some.'}
        dimmed={isPending}
      >
        {leads.map((lead) => (
          <LeadRow
            key={lead.place_id}
            lead={lead}
            assignees={showAssignees ? assignees : null}
            today={today}
          />
        ))}
      </DataTable>

      <div className="flex items-center justify-between mt-3 text-sm text-gray-500">
        <span>
          {firstShown}–{lastShown} of {total}
        </span>
        <div className="flex gap-2">
          <button
            disabled={filters.page <= 1}
            onClick={() => navigate({ page: filters.page - 1 })}
            className="px-3 py-1 rounded border border-gray-200 bg-white disabled:opacity-40 hover:border-gray-400"
          >
            Previous
          </button>
          <button
            disabled={lastShown >= total}
            onClick={() => navigate({ page: filters.page + 1 })}
            className="px-3 py-1 rounded border border-gray-200 bg-white disabled:opacity-40 hover:border-gray-400"
          >
            Next
          </button>
        </div>
      </div>
    </>
  )
}
