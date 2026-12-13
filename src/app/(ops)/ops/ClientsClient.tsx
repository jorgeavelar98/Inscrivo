'use client'

import { useSearchParams } from 'next/navigation'
import { MultiSelect } from '@/components/ui/MultiSelect'
import { formatCurrency } from '@/lib/format'
import {
  CLIENT_LEAD_STATUSES,
  CLIENT_LEAD_STATUS_LABELS,
  getClientStats,
  parseClientStatusFilter,
  type Client,
  type ClientLeadStatus,
} from '@/lib/clients'
import { CLIENT_COLUMNS, useClientRow } from './clientColumns'
import DataTable from '@/components/ui/DataTable'
import PageHeader from '@/components/ui/PageHeader'
import { StatCard, StatGrid } from '@/components/ui/StatCard'
import Toolbar from '@/components/ui/Toolbar'

/**
 * The Clients page. `clients` is the server's data: an edited row shows its change at once (see
 * useClientRow) and the stats and counts here follow when the refreshed data arrives.
 */
export default function ClientsClient({ clients }: { clients: Client[] }) {
  // The status filter lives in the URL (?status=active,demo_sent) so a filtered view survives a
  // reload or Back and can be shared. Clients are all loaded for the stat cards anyway, so
  // filtering happens here and the URL is updated in place, with no server round trip per tap.
  const searchParams = useSearchParams()
  const statusFilter = parseClientStatusFilter(searchParams.get('status') ?? undefined)
  function setStatusFilter(status: ClientLeadStatus[]) {
    const query = status.length ? `?status=${status.join(',')}` : ''
    window.history.replaceState(null, '', `${window.location.pathname}${query}`)
  }

  const stats = getClientStats(clients)
  const filtered = statusFilter.length === 0 ? clients : clients.filter((c) => statusFilter.includes(c.lead_status))
  const statusOptions = CLIENT_LEAD_STATUSES.map((s) => ({
    value: s,
    label: CLIENT_LEAD_STATUS_LABELS[s],
    count: clients.filter((c) => c.lead_status === s).length,
  }))
  const onlyStatus = (status: ClientLeadStatus) => statusFilter.length === 1 && statusFilter[0] === status

  return (
    <>
      <PageHeader title="Clients" description="Every business Inscrivo builds and hosts a site for." />

      <StatGrid>
        <StatCard
          label="Monthly revenue"
          value={formatCurrency(stats.mrrCents)}
          hint={`${stats.activeSubscriptions} active subscription${stats.activeSubscriptions === 1 ? '' : 's'}`}
          icon="dollar"
          tone="success"
        />
        <StatCard
          label="Active clients"
          value={stats.activeClients}
          icon="users"
          tone="info"
          onClick={() => setStatusFilter(onlyStatus('active') ? [] : ['active'])}
          active={onlyStatus('active')}
        />
        <StatCard
          label="Demos sent"
          value={stats.demosSent}
          hint="Waiting on a decision"
          icon="send"
          tone="highlight"
          onClick={() => setStatusFilter(onlyStatus('demo_sent') ? [] : ['demo_sent'])}
          active={onlyStatus('demo_sent')}
        />
        <StatCard
          label="Setup fee unpaid"
          value={stats.setupFeesUnpaid}
          hint="Active clients only"
          icon="card"
          tone={stats.setupFeesUnpaid > 0 ? 'warning' : 'neutral'}
        />
      </StatGrid>

      <Toolbar>
        <MultiSelect label="Status" options={statusOptions} value={statusFilter} onChange={setStatusFilter} />
      </Toolbar>

      <DataTable
        columns={CLIENT_COLUMNS}
        rows={filtered}
        rowKey={(client) => client.slug}
        useRow={useClientRow}
        emptyMessage="No clients here yet."
      />
    </>
  )
}
