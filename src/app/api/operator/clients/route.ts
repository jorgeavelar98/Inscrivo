import { type NextRequest } from 'next/server'
import { createOperatorClient } from '@/lib/supabase-admin'
import { createAdminClient } from '@/lib/supabase/admin'
import { readOperatorJson } from '@/lib/operator-api'
import { isClientLeadStatus, type ClientPatch } from '@/lib/clients'

/** Updates a client's lifecycle status or notes from the Clients page. */
export async function PATCH(request: NextRequest) {
  const parsed = await readOperatorJson(request)
  if ('error' in parsed) return parsed.error
  const { slug, lead_status, notes } = parsed.body

  if (typeof slug !== 'string' || !slug) {
    return Response.json({ error: 'slug required' }, { status: 400 })
  }

  const update: ClientPatch = {}
  if (lead_status !== undefined) {
    if (!isClientLeadStatus(lead_status)) {
      return Response.json({ error: 'invalid lead_status' }, { status: 400 })
    }
    update.lead_status = lead_status
  }
  if (notes !== undefined) {
    if (notes !== null && typeof notes !== 'string') {
      return Response.json({ error: 'notes must be a string' }, { status: 400 })
    }
    // Blank notes are stored as null, the same as a client nobody has written about (and as leads do)
    update.notes = notes === null || notes.trim() === '' ? null : notes
  }

  if (Object.keys(update).length === 0) {
    return Response.json({ error: 'nothing to update' }, { status: 400 })
  }

  const { data: business, error: lookupError } = await createAdminClient()
    .from('businesses')
    .select('id')
    .eq('slug', slug)
    .maybeSingle()
  if (lookupError) return Response.json({ error: lookupError.message }, { status: 500 })
  if (!business) return Response.json({ error: 'client not found' }, { status: 404 })

  // A business without an account row yet gets one on its first edit
  const { error } = await createOperatorClient()
    .from('client_accounts')
    .upsert({ business_id: business.id, ...update }, { onConflict: 'business_id' })
  if (error) return Response.json({ error: error.message }, { status: 500 })

  return Response.json({ ok: true })
}
