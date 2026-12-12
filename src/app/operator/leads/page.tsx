export const dynamic = 'force-dynamic'

import { redirect } from 'next/navigation'
import { checkOperatorCookie } from '@/lib/operator-auth'
import { todayForOperators } from '@/lib/format'
import { parseLeadFilters, toLeadsQueryString } from '@/lib/leads'
import { getAssignees, getFollowUpsDueCount, getLeadFacets, getLeadsPage, getStatusCounts } from '@/lib/leads-server'
import Unauthorized from '../_components/Unauthorized'
import LeadsClient from './LeadsClient'

export default async function LeadsPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>
}) {
  const isAuthed = await checkOperatorCookie()
  if (!isAuthed) return <Unauthorized />

  // Every filter lives in the URL, so the server does the filtering and paging and a filtered view
  // can be bookmarked or shared
  const filters = parseLeadFilters(await searchParams)
  const [page, counts, dueCount, facets] = await Promise.all([
    getLeadsPage(filters),
    getStatusCounts(filters),
    getFollowUpsDueCount(filters),
    getLeadFacets(),
  ])
  if ('outOfRange' in page) redirect(`/operator/leads${toLeadsQueryString({ ...filters, page: 1 })}`)

  const assignees = getAssignees()
  // Filter by anyone leads are assigned to, including names since removed from OPERATOR_ASSIGNEES
  const assigneeOptions = Array.from(new Set([...assignees, ...facets.assignees]))

  return (
    <LeadsClient
      leads={page.rows}
      total={page.total}
      counts={counts}
      dueCount={dueCount}
      filters={filters}
      categories={facets.categories}
      locations={facets.locations}
      assigneeOptions={assigneeOptions}
      assignees={assignees}
      today={todayForOperators()}
    />
  )
}
