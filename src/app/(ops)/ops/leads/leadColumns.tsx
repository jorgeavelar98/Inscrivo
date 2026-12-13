'use client'

import { Badge, badgeClasses } from '@/components/ui/Badge'
import { cx } from '@/components/ui/cx'
import { Input } from '@/components/ui/Field'
import { Icon } from '@/components/ui/Icon'
import { Select } from '@/components/ui/Select'
import { formatDate } from '@/lib/format'
import {
  LEAD_STATUSES,
  LEAD_STATUS_LABELS,
  LEAD_STATUS_TONES,
  WEBSITE_TYPE_LABELS,
  WEBSITE_TYPE_TONES,
  categoryLabel,
  onboardCommand,
  type LeadPatch,
  type LeadRow as Lead,
} from '@/lib/leads'
import { usePatchRow, type PatchRowState } from '../_lib/usePatchRow'
import BadgeSelect from '../_components/BadgeSelect'
import CopyButton from '@/components/ui/CopyButton'
import { EmptyValue, type Column } from '@/components/ui/DataTable'
import NotesCell from '../_components/NotesCell'

type LeadState = PatchRowState<Lead, LeadPatch>

/** The per-row hook for the Leads table: optimistic edits saved to the leads API. */
export function useLeadRow(lead: Lead): LeadState {
  return usePatchRow<Lead, LeadPatch>(lead, { url: '/api/operator/leads', key: { place_id: lead.place_id } })
}

/**
 * The Leads table, one entry per column: header, phone label and cell in the same place.
 * `assignees` is who a lead can be assigned to; with none, the Assigned column is left out.
 * `today` (YYYY-MM-DD) decides which follow-ups are overdue.
 */
export function leadColumns({ assignees, today }: { assignees: string[]; today: string }): Column<Lead, LeadState>[] {
  return [
    {
      key: 'business',
      header: 'Business',
      isTitle: true,
      className: 'md:min-w-56',
      cell: (lead, { saveFailed }) => (
        <>
          <a
            href={`https://www.google.com/maps/place/?q=place_id:${lead.place_id}`}
            target="_blank"
            rel="noopener noreferrer"
            className="font-semibold text-primary underline-offset-4 hover:underline"
          >
            {lead.name}
          </a>
          <div className="mt-0.5 text-xs text-muted">{lead.address}</div>
          {saveFailed && <div className="mt-1 text-xs font-medium text-danger">Couldn&apos;t save — try again</div>}
        </>
      ),
    },
    {
      key: 'category',
      header: 'Category',
      className: 'whitespace-nowrap text-foreground/80',
      cell: (lead) => categoryLabel(lead.category),
    },
    {
      key: 'phone',
      header: 'Phone',
      className: 'whitespace-nowrap',
      cell: (lead) =>
        lead.phone ? (
          <a href={`tel:${lead.phone}`} className="text-primary tabular-nums underline-offset-4 hover:underline">
            {lead.phone}
          </a>
        ) : (
          <EmptyValue />
        ),
    },
    {
      key: 'website',
      header: 'Website',
      className: 'whitespace-nowrap',
      cell: (lead) => {
        const tone = WEBSITE_TYPE_TONES[lead.website_type]
        return lead.website_uri ? (
          <a
            href={lead.website_uri}
            target="_blank"
            rel="noopener noreferrer"
            title={lead.website_uri}
            className={cx(badgeClasses(tone), 'transition-opacity hover:opacity-80')}
          >
            {WEBSITE_TYPE_LABELS[lead.website_type]}
            <Icon name="external" className="h-3 w-3" />
          </a>
        ) : (
          <Badge tone={tone}>{WEBSITE_TYPE_LABELS[lead.website_type]}</Badge>
        )
      },
    },
    {
      key: 'rating',
      header: 'Rating',
      className: 'whitespace-nowrap',
      cell: (lead) =>
        lead.rating != null ? (
          <span className="inline-flex items-center gap-1 font-medium text-foreground tabular-nums">
            <Icon name="star" filled className="h-3.5 w-3.5 text-accent" />
            {lead.rating}
            {lead.review_count != null && <span className="font-normal text-muted">({lead.review_count})</span>}
          </span>
        ) : (
          <EmptyValue />
        ),
    },
    {
      key: 'status',
      header: 'Status',
      cell: (_lead, { shown, save }) => (
        <BadgeSelect
          label="Lead status"
          value={shown.status}
          options={LEAD_STATUSES}
          labels={LEAD_STATUS_LABELS}
          tones={LEAD_STATUS_TONES}
          onChange={(status) => save({ status })}
        />
      ),
    },
    {
      key: 'assigned',
      header: 'Assigned',
      show: assignees.length > 0,
      cell: (_lead, { shown, save }) => {
        // A name no longer in OPERATOR_ASSIGNEES still shows rather than appearing unassigned
        const choices =
          shown.assigned_to && !assignees.includes(shown.assigned_to) ? [...assignees, shown.assigned_to] : assignees
        return (
          <Select
            size="sm"
            aria-label="Assigned to"
            value={shown.assigned_to ?? ''}
            options={[{ value: '', label: 'Unassigned' }, ...choices.map((a) => ({ value: a, label: a }))]}
            onChange={(assignee) => save({ assigned_to: assignee || null })}
            className="min-w-32"
          />
        )
      },
    },
    {
      key: 'follow-up',
      header: 'Follow-up',
      cell: (_lead, { shown, save }) => {
        const overdue = shown.next_follow_up !== null && shown.next_follow_up < today
        // Saved on blur, not on change: typing a year digit by digit passes through valid dates
        // like 0002-12-11, and saving each would race. A phone's date picker sets a whole date at
        // once and may never blur (tapping a nav link unmounts the input), so there a complete date
        // saves on change. The key resets the input when the saved value changes.
        const saveDate = (value: string) => {
          const next = value || null
          if (next !== shown.next_follow_up) save({ next_follow_up: next })
        }
        return (
          <Input
            type="date"
            size="sm"
            aria-label="Next follow-up"
            title={overdue ? 'Follow-up overdue' : undefined}
            invalid={overdue}
            key={shown.next_follow_up ?? ''}
            defaultValue={shown.next_follow_up ?? ''}
            onChange={(e) => {
              if (e.target.value && window.matchMedia('(pointer: coarse)').matches) saveDate(e.target.value)
            }}
            onBlur={(e) => saveDate(e.target.value)}
          />
        )
      },
    },
    {
      key: 'notes',
      header: 'Notes',
      className: 'md:w-56 md:min-w-48',
      cell: (lead, { shown, save }) => (
        <NotesCell heading={lead.name} value={shown.notes} onSave={(notes) => save({ notes })} />
      ),
    },
    {
      key: 'onboard',
      header: 'Onboard',
      className: 'whitespace-nowrap',
      cell: (lead) =>
        lead.client ? (
          <Badge tone="success" className="font-mono">
            <Icon name="check" className="h-3 w-3" />
            <span title={lead.client.name}>{lead.client.slug}</span>
          </Badge>
        ) : (
          <CopyButton value={onboardCommand(lead)} label="Copy command" icon="terminal" />
        ),
    },
    {
      key: 'found',
      header: 'Found',
      className: 'whitespace-nowrap text-muted',
      cell: (lead) => formatDate(lead.first_seen_at),
    },
  ]
}
