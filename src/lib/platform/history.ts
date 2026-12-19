/**
 * How the operator log (public.platform_activity, src/lib/platform/activity.ts) reads to a person:
 * each entry's title and its changes, from and to, in words. Pure, so every kind of entry is
 * tested, including the ones written before Phase 9 (camelCase keys, {from, to} at the top).
 */
import type { Json } from '@/lib/db/types'
import { formatMoney } from '@/lib/money'

export interface HistoryEntry {
  id: string
  actor: string | null
  action: string
  details: Json
  at: string
}

export interface HistoryChange {
  label: string
  from: string
  to: string
}

export interface HistoryLine {
  title: string
  changes: HistoryChange[]
  /** One line of detail for entries that aren't a change of values (an offer, a cancel) */
  note: string | null
}

type Format = (value: Json | undefined) => string

const onOff: Format = (v) => (v === true ? 'On' : v === false ? 'Off' : 'Default')
const days: Format = (v) => (typeof v === 'number' ? `${v} day${v === 1 ? '' : 's'}` : 'Default')
const bps: Format = (v) => (typeof v === 'number' ? `${(v / 100).toLocaleString('en-US', { maximumFractionDigits: 2 })}%` : 'Default')
const text: Format = (v) => (typeof v === 'string' && v ? v : v === null || v === undefined || v === '' ? 'Not set' : String(v))
const list: Format = (v) => (Array.isArray(v) ? (v.length ? v.join(', ') : 'None') : v === null || v === undefined ? 'Not set' : String(v))
const plain: Format = (v) => (v === null || v === undefined ? 'Default' : typeof v === 'object' ? JSON.stringify(v) : String(v))
const mode: Format = (v) => (v === true ? 'Live' : v === false ? 'Test' : 'Default')
const status: Format = (v) => (v === 'suspended' ? 'Suspended' : v === 'active' ? 'Active' : v === 'draft' ? 'Draft' : plain(v))
const staff: Format = (v) => (typeof v === 'number' ? String(v) : v === null ? 'Plan default' : 'Unlimited')

/** Every switch the log can name, by its column (snake_case) or its older camelCase name. */
const KEYS: Record<string, { label: string; format: Format }> = {
  lockout_days: { label: 'Lockout days', format: days },
  lock_takes_site_down: { label: 'Lock takes the site down', format: onOff },
  stripe_tax: { label: 'Stripe Tax', format: onOff },
  billing_livemode: { label: 'Billing mode', format: mode },
  deposit_fee_bps: { label: 'Card deposit fee', format: bps },
  support_email: { label: 'Support email', format: text },
  contact_inbox: { label: 'Contact form inbox', format: text },
  alert_emails: { label: 'Alert recipients', format: list },
  lead_assignees: { label: 'Lead assignees', format: list },
  google_sign_in: { label: 'Google sign-in button', format: onOff },
  phone_verification: { label: 'Phone verification', format: onOff },
  status: { label: 'Status', format: status },
  'entitlements.website': { label: 'Website extras', format: onOff },
  'entitlements.booking': { label: 'Booking and preorders', format: onOff },
  'entitlements.customDomain': { label: 'Own domain', format: onOff },
  'entitlements.removeBadge': { label: 'Hide the platform badge', format: onOff },
  'entitlements.deposits': { label: 'Card deposits', format: onOff },
  'entitlements.prioritySupport': { label: 'Priority support', format: onOff },
  'entitlements.staffCount': { label: 'Staff limit', format: staff },
}

const snake = (key: string) => key.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`)

export function describeKey(key: string): { label: string; format: Format } {
  return KEYS[key] ?? KEYS[snake(key)] ?? { label: key, format: plain }
}

const isRecord = (v: Json | undefined): v is { [k: string]: Json } => typeof v === 'object' && v !== null && !Array.isArray(v)
const isChange = (v: Json | undefined): v is { from: Json; to: Json } => isRecord(v) && 'from' in v && 'to' in v

function change(key: string, value: { from: Json; to: Json }): HistoryChange {
  const { label, format } = describeKey(key)
  return { label, from: format(value.from), to: format(value.to) }
}

/** `{key: {from, to}, ...}` as changes; other values are ignored */
function changesOf(details: Json): HistoryChange[] {
  if (!isRecord(details)) return []
  return Object.entries(details).flatMap(([k, v]) => (isChange(v) ? [change(k, v)] : []))
}

const PLAN_NAMES: Record<string, string> = { basic: 'Basic', standard: 'Standard', pro: 'Pro', custom: 'Custom' }
const planName = (v: Json | undefined) => (typeof v === 'string' ? PLAN_NAMES[v] ?? v : 'a plan')
const cents = (v: Json | undefined) => (typeof v === 'number' ? formatMoney(v) : null)

export function describeEntry(entry: Pick<HistoryEntry, 'action' | 'details'>): HistoryLine {
  const d = isRecord(entry.details) ? entry.details : {}
  const line = (title: string, note: string | null = null, changes: HistoryChange[] = []): HistoryLine => ({ title, changes, note })
  switch (entry.action) {
    case 'platform.settings':
      return line('Platform settings', null, changesOf(entry.details))
    case 'business.settings':
      return line('Business settings', null, changesOf(entry.details))
    case 'operators.add':
      return line('Operator added', text(d.email))
    case 'operators.remove':
      return line('Operator removed', text(d.email))
    case 'pricing.refresh':
      return line('Prices read again from Stripe')
    case 'operator.billing.offer': {
      const monthly = cents(d.monthlyCents)
      const setup = d.setupCents === null ? 'no setup fee' : cents(d.setupCents) ? `${cents(d.setupCents)} setup` : null
      const price = [monthly ? `${monthly}/month` : null, setup].filter(Boolean).join(', ')
      return line('Offer set', `${planName(d.plan)}${price ? ` · ${price}` : ''}`)
    }
    case 'operator.billing.remove_offer':
      return line('Offer removed')
    case 'operator.billing.comp':
      return line('Marked comped', planName(d.plan))
    case 'operator.billing.demo':
      return line('Back to demo')
    case 'operator.billing.cancel':
      return line(d.when === 'now' ? 'Subscription canceled now' : 'Subscription set to cancel at period end', text(d.subscription))
    case 'operator.billing.send_link':
      return line('Subscribe link emailed to the owner')
    // Before Phase 9 each billing number had its own entry, {from, to} at the top
    case 'operator.billing.lockout_days':
    case 'operator.billing.deposit_fee_bps':
    case 'operator.billing.lock_takes_site_down':
      return line('Billing settings', null, isChange(entry.details) ? [change(entry.action.slice('operator.billing.'.length), entry.details)] : [])
    default:
      return line(entry.action, null, changesOf(entry.details))
  }
}
