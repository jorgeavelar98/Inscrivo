'use client'

import { useOptimistic, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { formatDate } from '@/lib/format'
import {
  LEAD_STATUSES,
  LEAD_STATUS_LABELS,
  WEBSITE_TYPE_LABELS,
  categoryLabel,
  leadStatusBadgeClass,
  onboardCommand,
  type LeadPatch,
  type LeadRow as Lead,
} from '@/lib/leads'
import BadgeSelect from '../_components/BadgeSelect'
import CopyButton from '../_components/CopyButton'
import InlineNotes from '../_components/InlineNotes'

async function patchLead(placeId: string, patch: LeadPatch) {
  const res = await fetch('/api/operator/leads', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ place_id: placeId, ...patch }),
  })
  if (!res.ok) throw new Error('update failed')
}

export default function LeadRow({
  lead,
  assignees,
  today,
}: {
  lead: Lead
  /** Who the lead can be assigned to, or null to hide the column */
  assignees: string[] | null
  today: string
}) {
  const router = useRouter()
  const [, startTransition] = useTransition()
  const [saveFailed, setSaveFailed] = useState(false)
  // The server's row stays the source of truth: an edit shows immediately, and when the save
  // finishes the refreshed row replaces it — or, if the save failed, the old value comes back
  const [shown, applyPatch] = useOptimistic(lead, (current: Lead, patch: LeadPatch) => ({ ...current, ...patch }))

  function save(patch: LeadPatch) {
    setSaveFailed(false)
    startTransition(async () => {
      applyPatch(patch)
      try {
        await patchLead(lead.place_id, patch)
        // Updates after an await need their own startTransition to stay part of this action,
        // so the edited value stays on screen until the refreshed row arrives
        startTransition(() => router.refresh())
      } catch {
        setSaveFailed(true)
      }
    })
  }

  const overdue = shown.next_follow_up !== null && shown.next_follow_up < today
  // A name no longer in OPERATOR_ASSIGNEES still shows rather than appearing unassigned
  const assigneeChoices =
    assignees && shown.assigned_to && !assignees.includes(shown.assigned_to)
      ? [...assignees, shown.assigned_to]
      : (assignees ?? [])

  return (
    <tr className="border-b border-gray-100 hover:bg-gray-50 align-top">
      <td className="px-4 py-3 min-w-56">
        <a
          href={`https://www.google.com/maps/place/?q=place_id:${lead.place_id}`}
          target="_blank"
          rel="noopener noreferrer"
          className="font-medium text-gray-900 text-sm hover:underline"
        >
          {lead.name}
        </a>
        <div className="text-xs text-gray-500 mt-0.5">{lead.address}</div>
        {saveFailed && <div className="text-xs text-red-600 mt-1">Couldn&apos;t save — try again</div>}
      </td>

      <td className="px-4 py-3 text-sm text-gray-700 whitespace-nowrap">{categoryLabel(lead.category)}</td>

      <td className="px-4 py-3 text-sm whitespace-nowrap">
        {lead.phone ? (
          <a href={`tel:${lead.phone}`} className="text-blue-600 hover:underline">{lead.phone}</a>
        ) : (
          <span className="text-gray-400">—</span>
        )}
      </td>

      <td className="px-4 py-3 whitespace-nowrap">
        {lead.website_uri ? (
          <a
            href={lead.website_uri}
            target="_blank"
            rel="noopener noreferrer"
            title={lead.website_uri}
            className="text-xs font-semibold px-2 py-0.5 rounded bg-gray-100 text-gray-700 hover:bg-gray-200"
          >
            {WEBSITE_TYPE_LABELS[lead.website_type]} ↗
          </a>
        ) : (
          <span className="text-xs font-semibold px-2 py-0.5 rounded bg-gray-100 text-gray-700">
            {WEBSITE_TYPE_LABELS[lead.website_type]}
          </span>
        )}
      </td>

      <td className="px-4 py-3 text-sm text-gray-700 whitespace-nowrap">
        {lead.rating != null ? `★ ${lead.rating}` : '—'}
        {lead.review_count != null && <span className="text-gray-400"> ({lead.review_count})</span>}
      </td>

      <td className="px-4 py-3">
        <BadgeSelect
          value={shown.status}
          options={LEAD_STATUSES}
          labels={LEAD_STATUS_LABELS}
          badgeClass={leadStatusBadgeClass}
          onChange={(status) => save({ status })}
        />
      </td>

      {assignees && (
        <td className="px-4 py-3">
          <select
            value={shown.assigned_to ?? ''}
            onChange={(e) => save({ assigned_to: e.target.value || null })}
            className="text-sm bg-transparent border border-gray-200 rounded px-1.5 py-0.5 text-gray-700 cursor-pointer"
          >
            <option value="">Unassigned</option>
            {assigneeChoices.map((a) => (
              <option key={a} value={a}>{a}</option>
            ))}
          </select>
        </td>
      )}

      <td className="px-4 py-3">
        {/* Saved on blur, not on change: typing a year digit by digit passes through valid dates
            like 0002-12-11, and saving each would race. The key resets it when the saved value changes. */}
        <input
          type="date"
          key={shown.next_follow_up ?? ''}
          defaultValue={shown.next_follow_up ?? ''}
          onBlur={(e) => {
            const next = e.target.value || null
            if (next !== shown.next_follow_up) save({ next_follow_up: next })
          }}
          className={`text-sm border rounded px-1.5 py-0.5 ${
            overdue ? 'border-red-300 bg-red-50 text-red-700' : 'border-gray-200 text-gray-700'
          }`}
        />
      </td>

      <td className="px-4 py-3 w-56">
        <InlineNotes value={shown.notes} onSave={(notes) => save({ notes })} />
      </td>

      <td className="px-4 py-3 whitespace-nowrap">
        {lead.client ? (
          <span className="text-xs font-semibold text-green-700" title={lead.client.name}>
            → {lead.client.slug}
          </span>
        ) : (
          <CopyButton
            value={onboardCommand(lead)}
            label="Copy command"
            className="text-xs text-gray-500 hover:text-gray-900 underline"
          />
        )}
      </td>

      <td className="px-4 py-3 text-sm text-gray-500 whitespace-nowrap">{formatDate(lead.first_seen_at)}</td>
    </tr>
  )
}
