/**
 * Client types, vocabulary and summary stats for the operator Clients page (/ops). Safe to
 * import from client and server code; the database queries live in clients-server.ts.
 *
 * inscrivo.client_accounts and the client_overview view are in supabase/migrations. Keep
 * CLIENT_LEAD_STATUSES in sync with the lead_status CHECK constraint there.
 */

import type { Tone } from '@/components/ui/tones'
import { isBillingState, type BillingState } from '@/lib/billing/state'
import { statusEffect } from '@/lib/billing/statuses'

export const CLIENT_LEAD_STATUSES = ['prospect', 'demo_sent', 'active', 'churned'] as const
export type ClientLeadStatus = (typeof CLIENT_LEAD_STATUSES)[number]

export const CLIENT_LEAD_STATUS_LABELS: Record<ClientLeadStatus, string> = {
  prospect: 'Prospect',
  demo_sent: 'Demo sent',
  active: 'Active',
  churned: 'Churned',
}

export const CLIENT_LEAD_STATUS_TONES: Record<ClientLeadStatus, Tone> = {
  prospect: 'info',
  demo_sent: 'highlight',
  active: 'success',
  churned: 'danger',
}

export function isClientLeadStatus(value: unknown): value is ClientLeadStatus {
  return typeof value === 'string' && (CLIENT_LEAD_STATUSES as readonly string[]).includes(value)
}

/** The `status` URL parameter (comma-separated) as a list of valid lifecycle statuses. */
export function parseClientStatusFilter(param: string | string[] | undefined): ClientLeadStatus[] {
  const raw = Array.isArray(param) ? param.join(',') : (param ?? '')
  return raw.split(',').filter(isClientLeadStatus)
}

/** The platform's own facts about the business, next to the operator's CRM fields (status, plan…). */
export type BusinessStatus = 'draft' | 'active' | 'suspended'

export const BUSINESS_STATUS_TONES: Record<BusinessStatus, Tone> = {
  draft: 'neutral',
  active: 'success',
  suspended: 'danger',
}

export const BILLING_STATE_TONES: Record<BillingState, Tone> = {
  demo: 'neutral',
  offered: 'info',
  subscribed: 'success',
  comped: 'highlight',
}

/**
 * How a business's billing reads at a glance, wherever /ops shows it: the state it is in, then the
 * lock or the overdue clock if either is running. One function so the Clients column and the
 * business's own billing page can't drift apart, next to the other operator tone maps above.
 */
export function billingBadges(b: { billing_state: string; locked_at: string | null; billing_lapse_at: string | null }): { label: string; tone: Tone }[] {
  const badges: { label: string; tone: Tone }[] = [
    { label: b.billing_state, tone: isBillingState(b.billing_state) ? BILLING_STATE_TONES[b.billing_state] : 'neutral' },
  ]
  if (b.locked_at) badges.push({ label: 'Locked', tone: 'danger' })
  else if (b.billing_lapse_at) badges.push({ label: 'Overdue', tone: 'warning' })
  return badges
}

/**
 * The business's current subscription to the platform in the billing mode (currentSubscription,
 * src/lib/billing/current.ts): what it pays and whether it is paying.
 */
export interface ClientSubscription {
  status: string
  plan: string | null
  monthlyCents: number | null
}

/** A subscription's status as a badge: paying, a payment overdue, not paid yet, or ended. */
export function subscriptionBadge(status: string): { label: string; tone: Tone } {
  switch (statusEffect(status)) {
    case 'live':
      return { label: 'Paying', tone: 'success' }
    case 'lapsing':
      return { label: 'Payment overdue', tone: 'warning' }
    case 'ended':
      return { label: 'Ended', tone: 'danger' }
    default:
      return { label: 'Not paid yet', tone: 'neutral' }
  }
}

/** A row on the Clients page: client_overview plus the business's current subscription. */
export interface Client {
  slug: string
  name: string
  owner_name: string | null
  owner_emails: string[]
  owner_phone: string | null
  preview_url: string | null
  custom_domain: string | null
  lead_status: ClientLeadStatus
  notes: string | null
  created_at: string | null
  /** The platform's own state: whether it's live, what it's on, and how much it's used */
  status: BusinessStatus
  plan: string
  vertical: string
  member_count: number
  staff_count: number
  booking_count: number
  /** What the business pays the platform (src/lib/billing): its state, what is offered, and whether it is locked */
  billing_state: string
  billing_lapse_at: string | null
  locked_at: string | null
  offer_plan: string | null
  offer_monthly_cents: number | null
  offer_setup_cents: number | null
  deposit_fee_bps: number
  subscription: ClientSubscription | null
}

/** The columns the Clients page may change. */
export interface ClientPatch {
  lead_status?: ClientLeadStatus
  notes?: string | null
}

export interface ClientStats {
  /** Monthly recurring revenue: the monthly price of every subscription that is paying */
  mrrCents: number
  payingSubscriptions: number
  activeClients: number
  demosSent: number
  /** Businesses whose payment is overdue or that are locked */
  overdue: number
}

/**
 * The summary over the Clients page's stat cards. Pure, so the page can recompute it as rows
 * are edited.
 */
export function getClientStats(clients: Client[]): ClientStats {
  const stats: ClientStats = { mrrCents: 0, payingSubscriptions: 0, activeClients: 0, demosSent: 0, overdue: 0 }
  for (const client of clients) {
    if (client.subscription && statusEffect(client.subscription.status) === 'live') {
      stats.payingSubscriptions++
      stats.mrrCents += client.subscription.monthlyCents ?? 0
    }
    if (client.locked_at || client.billing_lapse_at) stats.overdue++
    if (client.lead_status === 'active') stats.activeClients++
    if (client.lead_status === 'demo_sent') stats.demosSent++
  }
  return stats
}
