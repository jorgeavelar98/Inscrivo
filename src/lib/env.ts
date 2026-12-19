/**
 * Server-side environment access. Throws a clear error naming the variable when one is missing,
 * instead of failing later inside a client library. Keep the list in sync with .env.example.
 */
import { readStripeConfig } from '@/lib/payments/mode'

function required(name: string): string {
  const value = process.env[name]
  if (!value) throw new Error(`Missing environment variable ${name} (see .env.example)`)
  return value
}

export const env = {
  supabaseUrl: () => required('NEXT_PUBLIC_SUPABASE_URL'),
  supabasePublishableKey: () => required('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY'),
  supabaseSecretKey: () => required('NEXT_SUPABASE_SECRET_KEY'),
  /**
   * Stripe keys for card deposits (Connect). Outside production only the `_TEST` names are read and
   * a live key throws; null when unset. See src/lib/payments/mode.ts.
   */
  stripe: () => readStripeConfig(process.env),
  resendApiKey: () => process.env.RESEND_API_KEY ?? null,
  cronSecret: () => process.env.CRON_SECRET ?? null,
  vercelToken: () => process.env.VERCEL_PERSONAL_ACCESS_TOKEN ?? null,
  vercelProjectId: () => process.env.VERCEL_PROJECT_ID ?? null,
  vercelTeamId: () => process.env.VERCEL_TEAM_ID ?? null,
  /** Places API (New), server-restricted. /ops → Onboard is off without it. */
  googlePlacesApiKey: () => process.env.GOOGLE_PLACES_API_KEY ?? null,
  /** Comma-separated emails allowed into /ops; unset means nobody (see src/lib/operator-access.ts) */
  operatorEmails: () => process.env.OPERATOR_EMAILS ?? '',
  /** Twilio's secrets for SMS codes. Whether customers get SMS codes is the operator's switch (platform_settings.phone_verification), on only while these are set. */
  twilio: () => ({ accountSid: process.env.TWILIO_ACCOUNT_SID ?? '', authToken: process.env.TWILIO_AUTH_TOKEN ?? '', from: process.env.TWILIO_FROM ?? '' }),
  twilioConfigured: () => Boolean(process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN && process.env.TWILIO_FROM),
  /** The Google button's fallback until an operator sets platform_settings.google_sign_in */
  googleAuthEnabled: () => process.env.NEXT_PUBLIC_GOOGLE_AUTH_ENABLED === 'true',
  /** The fallback until an operator sets platform_settings.lead_assignees (SUPPORT_EMAIL's is PLATFORM.email.support) */
  operatorAssignees: () => process.env.OPERATOR_ASSIGNEES ?? null,
}
