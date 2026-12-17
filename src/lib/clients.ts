/**
 * Client types, vocabulary and summary stats for the operator Clients page (/ops). Safe to
 * import from client and server code; the database queries live in clients-server.ts.
 *
 * inscrivo.clients and the client_overview view are defined in the InscrivoSites repo. Keep
 * CLIENT_LEAD_STATUSES in sync with the lead_status CHECK constraint there.
 */

import type { Tone } from '@/components/ui/tones'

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

/** Stripe subscription statuses → tone. Unknown statuses read as neutral. */
export function subscriptionTone(status: string | null): Tone {
  switch (status) {
    case 'active':
    case 'trialing':
      return 'success'
    case 'past_due':
    case 'incomplete':
      return 'warning'
    case 'canceled':
    case 'unpaid':
    case 'incomplete_expired':
      return 'danger'
    default:
      return 'neutral'
  }
}

/** "past_due" → "Past due". */
export function subscriptionLabel(status: string): string {
  const words = status.replace(/_+/g, ' ')
  return words.charAt(0).toUpperCase() + words.slice(1)
}

/** The platform's own facts about the business, next to the operator's CRM fields (status, plan…). */
export type BusinessStatus = 'draft' | 'active' | 'suspended'

export const BUSINESS_STATUS_TONES: Record<BusinessStatus, Tone> = {
  draft: 'neutral',
  active: 'success',
  suspended: 'danger',
}

/** A row on the Clients page: client_overview plus the operator token from client_secrets. */
export interface Client {
  slug: string
  name: string
  owner_name: string | null
  owner_emails: string[]
  owner_phone: string | null
  preview_url: string | null
  custom_domain: string | null
  subscription_status: string | null
  subscription_tier: string | null
  monthly_price_cents: number | null
  stripe_setup_fee_paid: boolean
  lead_status: ClientLeadStatus
  notes: string | null
  created_at: string | null
  operator_token: string | null
  /** The platform's own state: whether it's live, what it's on, and how much it's used */
  status: BusinessStatus
  plan: string
  vertical: string
  member_count: number
  staff_count: number
  booking_count: number
}

/** The columns the Clients page may change. */
export interface ClientPatch {
  lead_status?: ClientLeadStatus
  notes?: string | null
}

export interface ClientStats {
  /** Monthly recurring revenue: the monthly price of every active subscription */
  mrrCents: number
  activeSubscriptions: number
  activeClients: number
  demosSent: number
  /** Active clients who haven't paid the setup fee */
  setupFeesUnpaid: number
}

/**
 * The summary over the Clients page's stat cards. Pure, so the page can recompute it as rows
 * are edited.
 */
export function getClientStats(clients: Client[]): ClientStats {
  const stats: ClientStats = { mrrCents: 0, activeSubscriptions: 0, activeClients: 0, demosSent: 0, setupFeesUnpaid: 0 }
  for (const client of clients) {
    if (client.subscription_status === 'active') {
      stats.activeSubscriptions++
      stats.mrrCents += client.monthly_price_cents ?? 0
    }
    if (client.lead_status === 'active') {
      stats.activeClients++
      if (!client.stripe_setup_fee_paid) stats.setupFeesUnpaid++
    }
    if (client.lead_status === 'demo_sent') stats.demosSent++
  }
  return stats
}
