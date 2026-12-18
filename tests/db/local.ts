/**
 * Connection details for the local Supabase stack, read from `supabase status` so database tests
 * need no env setup. Refuses to run against anything but localhost: these tests write data.
 */
import { execSync } from 'node:child_process'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import type { Database, Json } from '@/lib/db/types'
import type { Entitlements } from '@/lib/entitlements'
import { FEATURES, featureAllowed, featureGranted, featureNeedsOffers, type Feature } from '@/lib/features'
import type { Permission, Role } from '@/lib/rbac'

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

/**
 * Every auth user's id by email, read page by page: `listUsers()` alone returns only the first
 * page (50), so once runs have left more users behind, a lookup would miss the seeded owner.
 */
export async function userIdsByEmail(): Promise<Map<string, string>> {
  const admin = adminClient()
  const ids = new Map<string, string>()
  for (let page = 1; ; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 1000 })
    if (error) throw error
    for (const u of data.users) if (u.email) ids.set(u.email, u.id)
    if (data.users.length < 1000) return ids
  }
}

export async function userIdByEmail(email: string): Promise<string | undefined> {
  return (await userIdsByEmail()).get(email)
}

/** A fresh confirmed user, signed in. */
export async function userClient(email: string, password = 'password123'): Promise<{ client: SupabaseClient<Database>; userId: string }> {
  const admin = adminClient()
  let userId = await userIdByEmail(email)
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

/**
 * The real `allowsFor` in src/lib/auth/access.ts, for tests that stub `requireBusinessAccess` /
 * `getBusinessContext` (so one copy of the rule can't drift from the production one, or from the
 * other mock). `can` should already be keyed to the stubbed role.
 */
export function mockAllows(role: Role, entitlements: Entitlements, db: SupabaseClient<Database>, businessId: string): (feature: Feature, permission?: Permission) => Promise<boolean> {
  let offers: ReturnType<typeof import('@/lib/booking/dashboard').getBookingOffers> | null = null
  return async (feature, permission) => {
    const base = { role, entitlements }
    if (!featureGranted(feature, base, permission)) return false
    if (!featureNeedsOffers(feature)) return true
    // Imported dynamically: it carries `server-only`, and this file is also imported by Playwright
    // e2e specs (for adminClient/SEED), which must never load it even transitively.
    offers ??= import('@/lib/booking/dashboard').then(({ getBookingOffers }) => getBookingOffers(db, businessId))
    return featureAllowed(feature, { ...base, offers: await offers }, permission)
  }
}

/**
 * A stand-in for `requireBusinessAccess` (there is no request to sign in through): the same two
 * checks as the real one, for a permission gate and a `{ feature }` gate alike, so every DB test
 * that stubs it behaves like production and none keeps its own copy. `business` builds the
 * business object an action reads (its `grants`, what the plan gives lock or no lock, decide
 * `allows`, as in production).
 */
export function mockRequireAccess(o: {
  role: () => Role
  userId: () => string
  business: (businessId: string, db: SupabaseClient<Database>) => Promise<{ grants: Entitlements }>
}) {
  return async (businessId: string, gate: Permission | { feature: Feature; permission?: Permission } | { permission: Permission; whileLocked: true }) => {
    const { ActionError } = await import('@/lib/actions')
    const { hasPermission } = await import('@/lib/rbac')
    const role = o.role()
    const can = (p: Permission) => hasPermission(role, p)
    const permission = typeof gate === 'string' ? gate : 'feature' in gate ? (gate.permission ?? FEATURES[gate.feature].permission) : gate.permission
    if (permission && !can(permission)) throw new ActionError('forbidden')
    const db = adminClient()
    const business = await o.business(businessId, db)
    const allows = mockAllows(role, business.grants, db, businessId)
    if (typeof gate !== 'string' && 'feature' in gate && !(await allows(gate.feature, gate.permission))) throw new ActionError('not_available')
    // The same rule as the real requireBusinessAccess: a locked business's dashboard is read-only
    const { lockRefuses } = await import('@/lib/billing/lock')
    const locked = (await adminClient().from('business_billing').select('locked_at').eq('business_id', businessId).maybeSingle()).data?.locked_at ?? null
    if (lockRefuses(gate, { locked: locked !== null, via: 'member' })) throw new ActionError('locked')
    return { user: { id: o.userId(), email: SEED.ownerEmail }, business, role, via: 'member' as const, db, can, allows }
  }
}

/** The entitlements of a business row, for a `mockRequireAccess` `business` that reads some columns of it. */
export async function businessWith<C extends string>(db: SupabaseClient<Database>, businessId: string, columns: C) {
  const { getEntitlements } = await import('@/lib/entitlements')
  const { data, error } = await db.from('businesses').select(`plan, entitlements, ${columns}`).eq('id', businessId).single()
  if (error) throw error
  const row = data as unknown as { plan: string; entitlements: unknown } & Record<string, unknown>
  const grants = getEntitlements(row.plan, row.entitlements)
  return { ...row, id: businessId, grants, entitlements: grants } as { id: string; grants: Entitlements; entitlements: Entitlements } & Record<string, unknown>
}
