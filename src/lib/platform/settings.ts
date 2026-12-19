import 'server-only'
import { revalidateTag } from 'next/cache'
import { z } from 'zod'
import { cachedRead, tags } from '@/lib/cache'
import { createAdminClient } from '@/lib/supabase/admin'
import { LOCKOUT_DAYS_MAX } from '@/lib/billing/lapse'
import { PLATFORM } from '@/lib/brand'
import { env } from '@/lib/env'
import {
  effectiveGoogleSignIn,
  effectiveLeadAssignees,
  effectivePhoneVerification,
  effectiveSupportEmail,
  emailList,
  nameList,
  operatorEmail,
} from './switches'

/**
 * The platform's operator switches (public.platform_settings, one row): defaults a business may
 * override in business_billing. Read through `getPlatformSettings` (cached, expired by
 * `updatePlatformSettings`), changed only through `updatePlatformSettings` (validated, logged to
 * public.platform_activity). Phase 9's control center grows this row and these two functions; env
 * vars stay for secrets and infrastructure.
 */
export interface PlatformSettings {
  /** Days of warning between a payment going overdue and the lock */
  lockoutDays: number
  /** Whether a locked business's public site answers like a suspended one */
  lockTakesSiteDown: boolean
  /** Stripe Tax on subscription checkouts */
  stripeTax: boolean
  /** The Stripe mode whose subscriptions change businesses (the database applies it too) */
  billingLivemode: boolean
  /** Where owners are told to write; null: SUPPORT_EMAIL, else the code's default */
  supportEmail: string | null
  /** Where the marketing site's contact form sends inquiries */
  contactInbox: string
  /** Who gets the operator alerts; empty: every operator */
  alertEmails: string[]
  /** The names leads can be assigned to; null: OPERATOR_ASSIGNEES */
  leadAssignees: string[] | null
  /** The dashboard's "Continue with Google" button; null: NEXT_PUBLIC_GOOGLE_AUTH_ENABLED. Never Supabase's provider. */
  googleSignIn: boolean | null
  /** Customers verify by SMS code (only while Twilio is configured too) */
  phoneVerification: boolean
}

export const platformSettingsPatch = z
  .object({
    lockoutDays: z.number().int().min(0).max(LOCKOUT_DAYS_MAX),
    lockTakesSiteDown: z.boolean(),
    stripeTax: z.boolean(),
    billingLivemode: z.boolean(),
    supportEmail: operatorEmail.nullable(),
    contactInbox: operatorEmail,
    alertEmails: emailList,
    leadAssignees: nameList.nullable(),
    googleSignIn: z.boolean().nullable(),
    phoneVerification: z.boolean(),
  })
  .partial()
  .strict()
export type PlatformSettingsPatch = z.infer<typeof platformSettingsPatch>

const COLUMNS = 'lockout_days, lock_takes_site_down, stripe_tax, billing_livemode, support_email, contact_inbox, alert_emails, lead_assignees, google_sign_in, phone_verification'

async function readPlatformSettings(): Promise<PlatformSettings> {
  const { data, error } = await createAdminClient().from('platform_settings').select(COLUMNS).single()
  if (error) throw new Error(`platform settings: ${error.message}`)
  return {
    lockoutDays: data.lockout_days,
    lockTakesSiteDown: data.lock_takes_site_down,
    stripeTax: data.stripe_tax,
    billingLivemode: data.billing_livemode,
    supportEmail: data.support_email,
    contactInbox: data.contact_inbox,
    alertEmails: data.alert_emails,
    leadAssignees: data.lead_assignees,
    googleSignIn: data.google_sign_in,
    phoneVerification: data.phone_verification,
  }
}

/** The settings, at most five minutes old; `updatePlatformSettings` refreshes them at once. */
export const getPlatformSettings = cachedRead(readPlatformSettings, ['platform-settings'], { tags: [tags.platform], revalidate: 300 })

export function expirePlatform(): void {
  revalidateTag(tags.platform, { expire: 0 })
}

/** The settings as they are now, past the cache: for money and lock decisions. */
export const getPlatformSettingsNow = readPlatformSettings

/** Each switch's column in public.platform_settings: the one map between the two names. */
const COLUMN_OF = {
  lockoutDays: 'lockout_days',
  lockTakesSiteDown: 'lock_takes_site_down',
  stripeTax: 'stripe_tax',
  billingLivemode: 'billing_livemode',
  supportEmail: 'support_email',
  contactInbox: 'contact_inbox',
  alertEmails: 'alert_emails',
  leadAssignees: 'lead_assignees',
  googleSignIn: 'google_sign_in',
  phoneVerification: 'phone_verification',
} as const satisfies Record<keyof PlatformSettings, string>

/** A switch refused for a reason of its own, beyond its type (the route answers with the code) */
export class PlatformSettingRefused extends Error {
  constructor(readonly code: 'twilio_missing') {
    super(code)
  }
}

/**
 * Changes the switches in `patch`. Validated here, then changed and logged (who, and each changed
 * column from and to) in one transaction by public.update_platform_settings, so no change goes
 * unrecorded. Returns the settings now. Callers are operator routes (readOperatorJson).
 */
export async function updatePlatformSettings(input: unknown, actorEmail: string | null): Promise<PlatformSettings> {
  const patch = platformSettingsPatch.parse(input)
  // SMS codes need Twilio's secrets in the environment: a switch on without them would offer
  // customers a code that never arrives
  if (patch.phoneVerification === true && !env.twilioConfigured()) throw new PlatformSettingRefused('twilio_missing')
  const columns = Object.fromEntries(Object.entries(patch).map(([k, v]) => [COLUMN_OF[k as keyof PlatformSettings], v]))
  if (!Object.keys(columns).length) return readPlatformSettings()
  const { error } = await createAdminClient().rpc('update_platform_settings', { p_patch: columns, p_actor: actorEmail ?? '' })
  if (error) throw new Error(`update platform settings: ${error.message}`)
  expirePlatform()
  return readPlatformSettings()
}

type Read = { fresh?: boolean }
const read = (o: Read = {}) => (o.fresh ? readPlatformSettings() : getPlatformSettings())

/** The address owners are told to write to (the Plan page, the reply-to of team invites). */
export async function supportEmail(o?: Read): Promise<string> {
  return effectiveSupportEmail((await read(o)).supportEmail, PLATFORM.email.support)
}

/** Whether the dashboard's sign-in offers "Continue with Google". Never changes Supabase's own provider. */
export async function googleSignInEnabled(o?: Read): Promise<boolean> {
  return effectiveGoogleSignIn((await read(o)).googleSignIn, env.googleAuthEnabled())
}

/** Whether customers may verify by SMS code now: the switch, and Twilio configured. */
export async function phoneVerificationEnabled(o?: Read): Promise<boolean> {
  return effectivePhoneVerification((await read(o)).phoneVerification, env.twilioConfigured())
}

/** The names leads can be assigned to. */
export async function leadAssignees(o?: Read): Promise<string[]> {
  return effectiveLeadAssignees((await read(o)).leadAssignees, env.operatorAssignees())
}
