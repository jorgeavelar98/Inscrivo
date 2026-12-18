// Server only: uses the service-role Supabase client. Client code imports '@/lib/clients' instead.
import { createOperatorClient } from '@/lib/supabase-admin'
import { tenantUrl } from '@/lib/brand'
import type { Client } from '@/lib/clients'

const CLIENT_COLUMNS =
  'slug, name, owner_name, owner_emails, owner_phone, custom_domain, subscription_status, subscription_tier, monthly_price_cents, stripe_setup_fee_paid, lead_status, notes, created_at, status, plan, vertical, member_count, staff_count, booking_count, billing_state, billing_lapse_at, locked_at, offer_plan, offer_monthly_cents, offer_setup_cents, deposit_fee_bps'

/**
 * Every business, newest first, from inscrivo.client_overview: public.businesses joined to the
 * operator-only inscrivo.client_accounts (pipeline status, owner contact, notes, subscription).
 */
export async function getClients(): Promise<Client[]> {
  const { data, error } = await createOperatorClient()
    .from('client_overview')
    .select(CLIENT_COLUMNS)
    .order('created_at', { ascending: false })
  if (error) throw new Error(`Failed to load clients: ${error.message}`)

  return (data ?? []).map((row) => ({
    ...(row as Omit<Client, 'preview_url' | 'operator_token'>),
    owner_emails: row.owner_emails ?? [],
    preview_url: tenantUrl(row.slug),
    // The old per-client operator tokens died with the per-client dashboards
    operator_token: null,
  }))
}
