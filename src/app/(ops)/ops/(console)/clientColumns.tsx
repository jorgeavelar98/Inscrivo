'use client'

import { Badge } from '@/components/ui/Badge'
import { Icon } from '@/components/ui/Icon'
import { formatCurrency, formatDate, toExternalUrl } from '@/lib/format'
import { appUrl } from '@/lib/brand'
import {
  billingBadges,
  BUSINESS_STATUS_TONES,
  CLIENT_LEAD_STATUSES,
  CLIENT_LEAD_STATUS_LABELS,
  CLIENT_LEAD_STATUS_TONES,
  subscriptionBadge,
  type BusinessStatus,
  type Client,
  type ClientPatch,
  type ClientSubscription,
} from '@/lib/clients'
import BadgeSelect from './_components/BadgeSelect'
import { EmptyValue, type Column } from '@/components/ui/DataTable'
import NotesCell from './_components/NotesCell'
import { usePatchRow, type PatchRowState } from './_lib/usePatchRow'

type ClientState = PatchRowState<Client, ClientPatch>

/** The business's current subscription: its plan and price, and its status unless it is paying. */
function SubscriptionLine({ subscription }: { subscription: ClientSubscription }) {
  const badge = subscriptionBadge(subscription.status)
  return (
    <div className="mt-1 flex flex-wrap items-center gap-1 text-xs text-muted">
      <span className="capitalize">{subscription.plan ?? 'Plan'}</span>
      {subscription.monthlyCents != null && <span>· {formatCurrency(subscription.monthlyCents)}/mo</span>}
      {badge.tone !== 'success' && <Badge tone={badge.tone}>{badge.label}</Badge>}
    </div>
  )
}

/** The per-row hook for the Clients table: optimistic edits saved to the clients API. */
export function useClientRow(client: Client): ClientState {
  return usePatchRow<Client, ClientPatch>(client, { url: '/api/operator/clients', key: { slug: client.slug } })
}

/** The Clients table, one entry per column: header, phone label and cell in the same place. */
export const CLIENT_COLUMNS: Column<Client, ClientState>[] = [
  {
    key: 'client',
    header: 'Client',
    isTitle: true,
    className: 'md:min-w-56',
    cell: (client, { saveFailed }) => {
      const liveUrl = client.custom_domain ?? client.preview_url
      return (
        <>
          <div className="font-semibold text-primary">{client.name}</div>
          {liveUrl && (
            <a
              href={toExternalUrl(liveUrl)}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-0.5 inline-flex max-w-[14rem] items-center gap-1 text-xs text-muted transition-colors hover:text-primary"
            >
              <span className="truncate">{liveUrl.replace(/^https?:\/\//, '')}</span>
              <Icon name="external" className="h-3 w-3" />
            </a>
          )}
          <div className="mt-0.5 font-mono text-xs text-muted/70">{client.slug}</div>
          <a
            href={appUrl(`/${client.slug}`)}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-1 inline-flex items-center gap-1 text-xs font-semibold text-accent-dark transition-colors hover:text-primary"
          >
            Open dashboard
            <Icon name="arrowRight" className="h-3 w-3" />
          </a>
          {saveFailed && <div className="mt-1 text-xs font-medium text-danger">Couldn&apos;t save — try again</div>}
        </>
      )
    },
  },
  {
    key: 'platform',
    header: 'Platform',
    cell: (client) => (
      <>
        <Badge tone={BUSINESS_STATUS_TONES[client.status as BusinessStatus] ?? 'neutral'}>{client.status}</Badge>
        <div className="mt-1 text-xs capitalize text-muted">
          {client.vertical} · {client.plan}
        </div>
      </>
    ),
  },
  {
    key: 'usage',
    header: 'Usage',
    className: 'whitespace-nowrap text-xs text-muted tabular-nums',
    cell: (client) => (
      <>
        <div>{client.booking_count} bookings</div>
        <div>
          {client.member_count} members · {client.staff_count} staff
        </div>
      </>
    ),
  },
  {
    key: 'lifecycle',
    header: 'Lifecycle',
    cell: (_client, { shown, save }) => (
      <BadgeSelect
        label="Lifecycle status"
        value={shown.lead_status}
        options={CLIENT_LEAD_STATUSES}
        labels={CLIENT_LEAD_STATUS_LABELS}
        tones={CLIENT_LEAD_STATUS_TONES}
        onChange={(lead_status) => save({ lead_status })}
      />
    ),
  },
  {
    key: 'owner',
    header: 'Owner',
    cell: (client) => {
      if (!client.owner_name && client.owner_emails.length === 0 && !client.owner_phone) return <EmptyValue />
      return (
        <div className="space-y-0.5">
          {client.owner_name && <div className="font-medium text-foreground">{client.owner_name}</div>}
          {client.owner_emails.map((email) => (
            <a key={email} href={`mailto:${email}`} className="block text-xs text-muted hover:text-primary">
              {email}
            </a>
          ))}
          {client.owner_phone && (
            <a href={`tel:${client.owner_phone}`} className="block text-xs text-muted tabular-nums hover:text-primary">
              {client.owner_phone}
            </a>
          )}
        </div>
      )
    },
  },
  {
    key: 'billing',
    header: 'Billing',
    cell: (client) => (
      <>
        <div className="flex flex-wrap items-center gap-1">
          {billingBadges(client).map((b) => (
            <Badge key={b.label} tone={b.tone}>{b.label}</Badge>
          ))}
        </div>
        {client.subscription && <SubscriptionLine subscription={client.subscription} />}
        {client.offer_plan && client.billing_state === 'offered' && (
          <div className="mt-1 text-xs capitalize text-muted">
            {client.offer_plan}
            {client.offer_monthly_cents ? ` · ${formatCurrency(client.offer_monthly_cents)}/mo` : ''}
          </div>
        )}
        {client.deposit_fee_bps > 0 && <div className="mt-1 text-xs text-muted">{client.deposit_fee_bps / 100}% deposit fee</div>}
        <a href={`/ops/billing/${client.slug}`} className="mt-1 inline-flex items-center gap-1 text-xs font-semibold text-accent-dark transition-colors hover:text-primary">
          Billing
          <Icon name="arrowRight" className="h-3 w-3" />
        </a>
      </>
    ),
  },
  {
    key: 'notes',
    header: 'Notes',
    className: 'md:w-56 md:min-w-48',
    cell: (client, { shown, save }) => (
      <NotesCell heading={client.name} value={shown.notes} onSave={(notes) => save({ notes })} />
    ),
  },
  {
    key: 'since',
    header: 'Since',
    className: 'whitespace-nowrap text-muted',
    cell: (client) => formatDate(client.created_at),
  },
]
