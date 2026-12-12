import { type NextRequest } from 'next/server'
import { checkOperatorCookie } from '@/lib/operator-auth'
import { createOperatorClient } from '@/lib/supabase-admin'
import { getAssignees } from '@/lib/leads-server'
import { isDateOnly, LEAD_STATUSES, type LeadPatch, type LeadStatus } from '@/lib/leads'

/**
 * Updates a lead's pipeline columns from the Leads page. Only status, assigned_to, notes and
 * next_follow_up can change here: the research columns belong to the InscrivoSites scripts and
 * client_id to onboarding, so they are never read from the body.
 */
export async function PATCH(request: NextRequest) {
  const isAuthed = await checkOperatorCookie()
  if (!isAuthed) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 })
  }

  let body: Record<string, unknown>
  try {
    body = await request.json()
  } catch {
    return Response.json({ error: 'invalid JSON' }, { status: 400 })
  }

  const { place_id, status, assigned_to, notes, next_follow_up } = body
  if (typeof place_id !== 'string' || !place_id) {
    return Response.json({ error: 'place_id required' }, { status: 400 })
  }

  const update: LeadPatch = {}
  if (status !== undefined) {
    if (typeof status !== 'string' || !(LEAD_STATUSES as readonly string[]).includes(status)) {
      return Response.json({ error: 'invalid status' }, { status: 400 })
    }
    update.status = status as LeadStatus
  }
  if (assigned_to !== undefined) {
    if (assigned_to !== null && (typeof assigned_to !== 'string' || !getAssignees().includes(assigned_to))) {
      return Response.json({ error: 'assigned_to must be one of OPERATOR_ASSIGNEES or null' }, { status: 400 })
    }
    update.assigned_to = assigned_to
  }
  if (notes !== undefined) {
    if (typeof notes !== 'string') {
      return Response.json({ error: 'notes must be a string' }, { status: 400 })
    }
    // Blank notes are stored as null, the same as a lead nobody has written about
    update.notes = notes.trim() === '' ? null : notes
  }
  if (next_follow_up !== undefined) {
    if (next_follow_up !== null && (typeof next_follow_up !== 'string' || !isDateOnly(next_follow_up))) {
      return Response.json({ error: 'next_follow_up must be YYYY-MM-DD or null' }, { status: 400 })
    }
    update.next_follow_up = next_follow_up
  }

  if (Object.keys(update).length === 0) {
    return Response.json({ error: 'nothing to update' }, { status: 400 })
  }

  const { data, error } = await createOperatorClient()
    .from('leads')
    .update(update)
    .eq('place_id', place_id)
    .select('place_id')

  if (error) {
    return Response.json({ error: error.message }, { status: 500 })
  }
  if (!data || data.length === 0) {
    return Response.json({ error: 'lead not found' }, { status: 404 })
  }

  return Response.json({ ok: true })
}
