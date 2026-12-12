// Server only: uses the service-role Supabase client. Client code imports '@/lib/clients' instead.
import { createOperatorClient } from '@/lib/supabase-admin'
import type { Client } from '@/lib/clients'

const CLIENT_COLUMNS =
  'id, slug, name, owner_name, owner_emails, owner_phone, preview_url, custom_domain, subscription_status, subscription_tier, monthly_price_cents, stripe_setup_fee_paid, lead_status, notes, created_at'

/**
 * Every client, newest first. client_overview is the secret-free join of clients + hosting +
 * billing; operator tokens live in client_secrets and are merged in by client id.
 */
export async function getClients(): Promise<Client[]> {
  const supabase = createOperatorClient()
  const [overview, secrets] = await Promise.all([
    supabase.from('client_overview').select(CLIENT_COLUMNS).order('created_at', { ascending: false }),
    supabase.from('client_secrets').select('client_id, operator_token'),
  ])

  if (overview.error) throw new Error(`Failed to load clients: ${overview.error.message}`)
  // Without tokens the page still works; the token column just shows a dash
  if (secrets.error) console.warn(`[clients] Could not load operator tokens: ${secrets.error.message}`)

  const tokens = new Map((secrets.data ?? []).map((s) => [s.client_id, s.operator_token as string | null]))
  return (overview.data ?? []).map(({ id, ...client }) => ({
    ...(client as Omit<Client, 'stripe_setup_fee_paid' | 'operator_token'>),
    owner_emails: client.owner_emails ?? [],
    // Billing is created on first payment, so a client without a row has no setup-fee flag yet
    stripe_setup_fee_paid: client.stripe_setup_fee_paid ?? false,
    operator_token: tokens.get(id) ?? null,
  }))
}
