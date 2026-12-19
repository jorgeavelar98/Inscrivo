'use client'

import { useRef, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/Button'
import { SearchInput, ToggleButton } from '@/components/ui/Field'
import { Icon } from '@/components/ui/Icon'
import { MultiSelect } from '@/components/ui/MultiSelect'
import { Select } from '@/components/ui/Select'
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
  type LeadStatus,
} from '@/lib/leads'
import DataTable from '@/components/ui/DataTable'
import PageHeader from '@/components/ui/PageHeader'
import Pagination from '@/components/ui/Pagination'
import { StatCard, StatGrid } from '@/components/ui/StatCard'
import Toolbar from '@/components/ui/Toolbar'
import { leadColumns, useLeadRow } from './leadColumns'

const ALL = 'all'

export default function LeadsClient({
  leads,
  total,
  counts,
  dueCount,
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
  /** Leads with a follow-up due, under every filter except status (like `counts`) */
  dueCount: number
  filters: LeadFilters
  categories: string[]
  locations: string[]
  /** Everyone leads can be filtered by */
  assigneeOptions: string[]
  /** Everyone leads can be assigned to (the lead assignees set in /ops, else OPERATOR_ASSIGNEES); empty hides assignment */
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
    startTransition(() => router.push(`/ops/leads${toLeadsQueryString(next)}`))
  }

  function handleSearchChange(value: string) {
    setSearch(value)
    clearTimeout(searchTimer.current)
    searchTimer.current = setTimeout(() => navigate({ q: value.trim() }), 300)
  }

  const allCount = LEAD_STATUSES.reduce((sum, s) => sum + counts[s], 0)
  const statusOptions = LEAD_STATUSES.map((s) => ({ value: s, label: LEAD_STATUS_LABELS[s], count: counts[s] }))
  const onlyStatus = (status: LeadStatus) => filters.status.length === 1 && filters.status[0] === status

  const hasFilters = toLeadsQueryString({ ...filters, page: 1, sort: 'reviews' }) !== ''
  // The stat cards and pills count across every filter except status
  const hasCountFilters = toLeadsQueryString({ ...filters, status: [], page: 1, sort: 'reviews' }) !== ''

  const columns = leadColumns({ assignees, today })

  return (
    <>
      <PageHeader title="Leads" description="Local businesses found by find-leads, ready to pitch." />

      <StatGrid>
        <StatCard
          label="Leads"
          value={allCount.toLocaleString('en-US')}
          hint={hasCountFilters ? 'Matching your filters' : 'In the pipeline'}
          icon="target"
          tone="info"
        />
        <StatCard
          label="Follow-ups due"
          value={dueCount.toLocaleString('en-US')}
          hint={filters.due ? 'Showing only these' : 'Today or earlier'}
          icon="clock"
          tone={dueCount > 0 ? 'warning' : 'neutral'}
          onClick={() => navigate({ due: !filters.due })}
          active={filters.due}
        />
        <StatCard
          label="Interested"
          value={counts.interested.toLocaleString('en-US')}
          icon="heart"
          tone="highlight"
          onClick={() => navigate({ status: onlyStatus('interested') ? [] : ['interested'] })}
          active={onlyStatus('interested')}
        />
        <StatCard
          label="Converted"
          value={counts.converted.toLocaleString('en-US')}
          hint={allCount > 0 ? `${Math.round((counts.converted / allCount) * 100)}% of leads` : undefined}
          icon="check"
          tone="success"
          onClick={() => navigate({ status: onlyStatus('converted') ? [] : ['converted'] })}
          active={onlyStatus('converted')}
        />
      </StatGrid>

      <div className="mb-3">
        <SearchInput
          value={search}
          onChange={(e) => handleSearchChange(e.target.value)}
          placeholder="Search name, city, phone"
          aria-label="Search leads"
          className="w-full"
        />
      </div>

      <Toolbar>
        <MultiSelect
          label="Status"
          options={statusOptions}
          value={filters.status}
          onChange={(status) => navigate({ status })}
        />

        <MultiSelect
          label="Category"
          options={categories.map((c) => ({ value: c, label: categoryLabel(c) }))}
          value={filters.category}
          onChange={(category) => navigate({ category })}
        />

        <MultiSelect
          label="Location"
          options={locations.map((l) => ({ value: l, label: l }))}
          value={filters.location}
          onChange={(location) => navigate({ location })}
        />

        {assigneeOptions.length > 0 && (
          <Select
            label="Assigned"
            value={filters.assignee ?? ALL}
            options={[
              { value: ALL, label: 'Anyone' },
              { value: UNASSIGNED, label: 'Unassigned' },
              ...assigneeOptions.map((a) => ({ value: a, label: a })),
            ]}
            onChange={(assignee) => navigate({ assignee: assignee === ALL ? null : assignee })}
          />
        )}

        <Select
          label="Sort"
          value={filters.sort}
          options={LEAD_SORTS.map((sort) => ({ value: sort, label: LEAD_SORT_LABELS[sort] }))}
          onChange={(sort) => navigate({ sort })}
        />

        <ToggleButton size="sm" icon="clock" pressed={filters.due} onPressedChange={(due) => navigate({ due })}>
          Follow-ups due
        </ToggleButton>

        {hasFilters && (
          <Button
            variant="subtle"
            size="sm"
            onClick={() => {
              setSearch('')
              navigate({ status: [], category: [], location: [], assignee: null, q: '', due: false })
            }}
          >
            <Icon name="x" className="h-3.5 w-3.5" />
            Clear filters
          </Button>
        )}
      </Toolbar>

      <DataTable
        columns={columns}
        rows={leads}
        rowKey={(lead) => lead.place_id}
        useRow={useLeadRow}
        emptyMessage={hasFilters ? 'No leads match these filters.' : 'No leads yet. Run find-leads in InscrivoSites to add some.'}
        dimmed={isPending}
      />

      <Pagination
        page={filters.page}
        pageSize={LEADS_PAGE_SIZE}
        total={total}
        onPageChange={(page) => navigate({ page })}
      />
    </>
  )
}
