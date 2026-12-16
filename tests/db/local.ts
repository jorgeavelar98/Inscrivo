/**
 * Connection details for the local Supabase stack, read from `supabase status` so database tests
 * need no env setup. Refuses to run against anything but localhost: these tests write data.
 */
import { execSync } from 'node:child_process'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import type { Database, Json } from '@/lib/db/types'

let cached: Record<string, string> | null = null

export function localEnv(): { url: string; publishableKey: string; secretKey: string; dbUrl: string; mailpitUrl: string } {
  cached ??= Object.fromEntries(
    execSync('npx supabase status -o env', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
      .split('\n')
      .flatMap((line) => {
        const match = line.match(/^([A-Z_]+)="?(.*?)"?$/)
        return match ? [[match[1], match[2]]] : []
      }),
  )
  const env = {
    url: cached.API_URL,
    publishableKey: cached.PUBLISHABLE_KEY || cached.ANON_KEY,
    secretKey: cached.SECRET_KEY || cached.SERVICE_ROLE_KEY,
    dbUrl: cached.DB_URL,
    mailpitUrl: cached.MAILPIT_URL || 'http://127.0.0.1:54324',
  }
  if (!/^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(env.url ?? '') || !/@(127\.0\.0\.1|localhost):/.test(env.dbUrl ?? '')) {
    throw new Error('Database tests only run against the local Supabase stack (npm run db:start)')
  }
  return env
}

export function adminClient(): SupabaseClient<Database> {
  const env = localEnv()
  return createClient<Database>(env.url, env.secretKey, { auth: { persistSession: false } })
}

export function anonClient(): SupabaseClient<Database> {
  const env = localEnv()
  return createClient<Database>(env.url, env.publishableKey, { auth: { persistSession: false } })
}

/** A fresh confirmed user, signed in. */
export async function userClient(email: string, password = 'password123'): Promise<{ client: SupabaseClient<Database>; userId: string }> {
  const admin = adminClient()
  const { data: existing } = await admin.auth.admin.listUsers()
  let userId = existing.users.find((u) => u.email === email)?.id
  if (!userId) {
    const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true })
    if (error) throw error
    userId = data.user.id
  }
  const client = anonClient()
  const { error } = await client.auth.signInWithPassword({ email, password })
  if (error) throw error
  return { client, userId }
}

export const SEED = {
  businessId: '22222222-2222-4222-8222-222222222222',
  ownerEmail: 'owner@example.com',
}

type Settings = { [key: string]: Json }

/**
 * Changes a business's booking settings for a test (`change` gets what they are now) and returns
 * how to put them back, for a `finally` or an `afterAll`.
 */
export async function changeBookingSettings(businessId: string, change: (settings: Settings) => Settings): Promise<() => Promise<void>> {
  const admin = adminClient()
  const { data, error } = await admin.from('businesses').select('booking_settings').eq('id', businessId).single()
  if (error) throw new Error(`read settings: ${error.message}`)
  const before = data.booking_settings as Settings
  const write = async (settings: Settings) => {
    const { error: writeError } = await admin.from('businesses').update({ booking_settings: settings }).eq('id', businessId)
    if (writeError) throw new Error(`write settings: ${writeError.message}`)
  }
  await write(change(before))
  return () => write(before)
}

/** Card deposits turned on or off (booking_settings.payments.card) */
export const cardDeposits = (on: boolean) => (settings: Settings): Settings => ({ ...settings, payments: { ...((settings.payments ?? {}) as Settings), card: on } })
