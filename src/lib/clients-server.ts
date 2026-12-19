// Server only: uses the service-role Supabase client. Client code imports '@/lib/clients' instead.
import { createAdminClient, createOperatorClient } from '@/lib/supabase/admin'
import { tenantUrl } from '@/lib/brand'
import { currentSubscription } from '@/lib/billing/current'
import { getPlatformSettings } from '@/lib/platform/settings'
import type { Client, ClientSubscription } from '@/lib/clients'

const CLIENT_COLUMNS =
  'id, slug, name, owner_name, owner_emails, owner_phone, custom_domain, lead_status, notes, created_at, status, plan, vertical, member_count, staff_count, booking_count, billing_state, billing_lapse_at, locked_at, offer_plan, offer_monthly_cents, offer_setup_cents, deposit_fee_bps'

/**
 * Every business, newest first, from inscrivo.client_overview (public.businesses with the
 * operator's CRM fields from inscrivo.client_accounts), each with its current subscription to the
 * platform in the billing mode, picked by the billing code's own rule.
 */
export async function getClients(): Promise<Client[]> {
  const [{ data, error }, subscriptions] = await Promise.all([
    createOperatorClient().from('client_overview').select(CLIENT_COLUMNS).order('created_at', { ascending: false }),
    currentSubscriptions(),
  ])
  if (error) throw new Error(`Failed to load clients: ${error.message}`)

  return (data ?? []).map(({ id, ...row }) => ({
    ...(row as Omit<Client, 'preview_url' | 'subscription'>),
    owner_emails: row.owner_emails ?? [],
    preview_url: tenantUrl(row.slug),
    subscription: subscriptions.get(id) ?? null,
  }))
}

/** The current subscription of every business that has one, in the billing mode (shown on a page, so the cached mode) */
async function currentSubscriptions(): Promise<Map<string, ClientSubscription>> {
  const { billingLivemode } = await getPlatformSettings()
  const { data, error } = await createAdminClient()
    .from('billing_subscriptions')
    .select('business_id, stripe_subscription_id, status, plan, monthly_cents, stripe_created_at')
    .eq('livemode', billingLivemode)
  if (error) throw new Error(`Failed to load subscriptions: ${error.message}`)

  const byBusiness = new Map<string, { id: string; status: string; createdAt: string; plan: string | null; monthlyCents: number | null }[]>()
  for (const r of data ?? []) {
    const rows = byBusiness.get(r.business_id) ?? []
    rows.push({ id: r.stripe_subscription_id, status: r.status, createdAt: r.stripe_created_at, plan: r.plan, monthlyCents: r.monthly_cents })
    byBusiness.set(r.business_id, rows)
  }
  const current = new Map<string, ClientSubscription>()
  for (const [businessId, rows] of byBusiness) {
    const sub = currentSubscription(rows)
    if (sub) current.set(businessId, { status: sub.status, plan: sub.plan, monthlyCents: sub.monthlyCents })
  }
  return current
}
