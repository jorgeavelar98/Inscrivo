import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import postgres from 'postgres'
import { FX, legacyFixture } from '@/lib/legacy/fixtures'
import { runMigration, type MigrationReport } from '@/lib/legacy/run'
import { SEED, adminClient, anonClient, localEnv } from './local'

/**
 * scripts/migrate-legacy.ts end to end, on the local stack only. Builds the legacy tables and
 * buckets from the synthetic fixture (src/lib/legacy/fixtures.ts), then checks a dry run writes
 * nothing, --apply writes rows and copies files, and a second --apply adds nothing.
 */

const LEGACY_DDL = `
create table legacy_inscrivo.clients (id uuid primary key, slug text not null, name text not null, vertical text, owner_name text, owner_phone text, owner_emails text[], config jsonb);
create table legacy_inscrivo.client_hosting (client_id uuid primary key, custom_domain text);
create table legacy_preordy.vendors (id uuid primary key, slug text not null, display_name text not null, bio text, contact_email text, phone text, website text, address jsonb, business_hours jsonb, policies jsonb, storefront_theme jsonb, storefront_config jsonb, fulfillment_defaults jsonb, pickup_instructions text, timezone text, created_at timestamptz);
create table legacy_preordy.vendor_members (id uuid primary key, vendor_id uuid, user_id uuid, role text, status text default 'active');
create table legacy_preordy.categories (id uuid primary key, vendor_id uuid, name text, sort_order int, is_active boolean);
create table legacy_preordy.items (id uuid primary key, vendor_id uuid, category_id uuid, title text, description text, pricing jsonb, photos jsonb, option_groups jsonb, attached_option_group_ids jsonb, custom_fields jsonb, quantity_constraints jsonb, fulfillment_overrides jsonb, is_active boolean, created_at timestamptz);
create table legacy_preordy.category_option_groups (id uuid primary key, vendor_id uuid, category_id uuid, name text, required boolean, min_select int, max_select int, options jsonb, sort_order int, is_active boolean);
create table legacy_preordy.recurring_pickup_windows (id uuid primary key, vendor_id uuid, day_of_week smallint, start_time time, end_time time, capacity_max int, is_active boolean);
create table legacy_preordy.pickup_windows (id uuid primary key, vendor_id uuid, start_at timestamptz, end_at timestamptz);
create table legacy_preordy.blocked_dates (id uuid primary key, vendor_id uuid, blocked_on date, reason text);
create table legacy_preordy.orders (id uuid primary key, vendor_id uuid, customer jsonb, status text, pickup jsonb, pricing_snapshot jsonb, payment_snapshot jsonb, items_snapshot jsonb, customer_notes text, vendor_message text, audit jsonb, created_at timestamptz);
`
const LEGACY_TABLES = [...LEGACY_DDL.matchAll(/create table (\S+)/g)].map((m) => m[1])
const BUSINESS_IDS = [FX.vendorId, FX.roofClientId, FX.cafeClientId]
const FIXTURE_BUCKETS = ['fx-cheesecake', 'fx-roofing', 'storefront-assets', 'order-attachments']

const env = localEnv()
const sql = postgres(env.dbUrl, { max: 1, onnotice: () => {} })
const admin = adminClient()
const options = { databaseUrl: env.dbUrl, supabaseUrl: env.url, serviceKey: env.secretKey }

async function removeFolder(bucket: string, prefix: string) {
  const { data } = await admin.storage.from(bucket).list(prefix, { limit: 1000 })
  for (const entry of data ?? []) {
    const path = `${prefix}/${entry.name}`
    if (entry.id === null) await removeFolder(bucket, path)
    else await admin.storage.from(bucket).remove([path])
  }
}

async function cleanup() {
  await sql`delete from public.bookings where business_id = any(${BUSINESS_IDS})`
  await sql`delete from public.businesses where id = any(${BUSINESS_IDS})`
  await sql`delete from inscrivo.leads where place_id like 'fx-place-%'`
  for (const table of LEGACY_TABLES) await sql.unsafe(`drop table if exists ${table}`)
  for (const id of BUSINESS_IDS) {
    await removeFolder('business-media', id)
    await removeFolder('booking-uploads', id)
  }
  for (const bucket of FIXTURE_BUCKETS) {
    await admin.storage.emptyBucket(bucket)
    await admin.storage.deleteBucket(bucket)
  }
}

const inserted = (report: MigrationReport) =>
  report.businesses.reduce((n, b) => n + Object.values(b.tables).reduce((m, t) => m + t.inserted, 0), 0)

describe('migrate-legacy', () => {
  beforeAll(async () => {
    const [{ existing }] = await sql<{ existing: number }[]>`
      select count(*)::int as existing from information_schema.tables where table_schema in ('legacy_preordy', 'legacy_inscrivo')`
    if (existing) throw new Error('The local database already has legacy tables; this test needs an empty legacy schema (npm run db:reset)')
    await cleanup()

    const fx = legacyFixture()
    const [owner] = await sql<{ id: string }[]>`select id from auth.users where email = ${SEED.ownerEmail}`
    fx.vendorMembers = fx.vendorMembers.map((m) => ({ ...m, user_id: owner.id }))

    await sql.unsafe(LEGACY_DDL)
    const load = (table: string, list: unknown[]) =>
      sql.unsafe(`insert into ${table} select * from jsonb_populate_recordset(null::${table}, $1::jsonb)`, [list as postgres.JSONValue])
    await load('legacy_inscrivo.clients', fx.clients)
    await load('legacy_inscrivo.client_hosting', fx.hosting)
    await load('legacy_preordy.vendors', fx.vendors)
    await load('legacy_preordy.vendor_members', fx.vendorMembers)
    await load('legacy_preordy.categories', fx.categories)
    await load('legacy_preordy.items', fx.items)
    await load('legacy_preordy.category_option_groups', fx.categoryOptionGroups)
    await load('legacy_preordy.recurring_pickup_windows', fx.recurringWindows)
    await load('legacy_preordy.blocked_dates', fx.blockedDates)
    await load('legacy_preordy.orders', fx.orders)
    await load('legacy_preordy.pickup_windows', [
      { id: '5a5a5a5a-1111-4111-8111-111111111111', vendor_id: FX.vendorId, start_at: '2026-01-01T17:00:00Z', end_at: '2026-01-01T18:00:00Z' },
      { id: '5a5a5a5a-1111-4111-8111-111111111112', vendor_id: FX.vendorId, start_at: '2026-01-02T17:00:00Z', end_at: '2026-01-02T18:00:00Z' },
    ])
    for (const lead of fx.leads) {
      await sql`
        insert into inscrivo.leads (place_id, category, name, address, city, state, website_type, search_query, client_id)
        values (${lead.place_id}, 'test', 'Fixture lead', '1 Test St', 'Modesto', 'CA', 'no-website', 'fixture', ${lead.client_id})`
    }

    for (const bucket of FIXTURE_BUCKETS) {
      const { error } = await admin.storage.createBucket(bucket, { public: bucket !== 'order-attachments' })
      if (error) throw error
      for (const path of fx.bucketFiles[bucket] ?? []) {
        const type = path.endsWith('.png') ? 'image/png' : 'image/jpeg'
        const { error: uploadError } = await admin.storage.from(bucket).upload(path, new Blob([`fixture ${path}`], { type }), { contentType: type })
        if (uploadError) throw uploadError
      }
    }
  })

  afterAll(async () => {
    await cleanup()
    await sql.end()
  })

  it('dry run executes every insert, then writes nothing', async () => {
    const report = await runMigration({ ...options, apply: false })
    expect(report.applied).toBe(false)
    expect(report.businesses.map((b) => b.slug).sort()).toEqual(['fx-cafe', 'fx-cheesecake', 'fx-roofing'])
    expect(report.businesses.every((b) => b.tables.businesses.inserted === 1)).toBe(true)
    expect(report.leads.inserted).toBe(1)
    expect(report.plan.oneOffWindowsSkipped).toBe(2)

    const [{ count }] = await sql<{ count: number }[]>`select count(*)::int as count from public.businesses where id = any(${BUSINESS_IDS})`
    expect(count).toBe(0)
    const [lead] = await sql<{ business_id: string | null }[]>`select business_id from inscrivo.leads where place_id = 'fx-place-1'`
    expect(lead.business_id).toBeNull()
    const { data } = await admin.storage.from('business-media').list(FX.vendorId)
    expect(data ?? []).toEqual([])
  })

  it('--apply writes the businesses, catalog, orders and leads and copies the files', async () => {
    const report = await runMigration({ ...options, apply: true })
    expect(report.applied).toBe(true)
    const bakery = report.businesses.find((b) => b.slug === 'fx-cheesecake')!
    for (const table of ['catalog_items', 'catalog_categories', 'bookings', 'customers', 'pickup_windows', 'time_off', 'domains']) {
      expect(bakery.tables[table].inserted, table).toBe(bakery.tables[table].planned)
    }

    const items = await sql<{ name: string; price_cents: number | null; booking_mode: string }[]>`
      select name, price_cents, booking_mode from public.catalog_items where business_id = ${FX.vendorId} order by name`
    expect(items.map((i) => i.name)).toEqual(['Brownie Box', 'Cheesecake', 'Cold Brew', 'Cookies'])
    expect(items.find((i) => i.name === 'Cheesecake')).toMatchObject({ price_cents: 5000, booking_mode: 'preorder' })

    const bookings = await sql<{ id: string; status: string; reference: string }[]>`
      select id, status, reference from public.bookings where business_id = ${FX.vendorId} order by created_at`
    expect(bookings.map((b) => [b.id, b.status])).toEqual([
      [FX.orderPending, 'pending'],
      [FX.orderApproved, 'confirmed'],
    ])

    const [member] = await sql<{ role: string }[]>`
      select m.role from public.business_members m join auth.users u on u.id = m.user_id
      where m.business_id = ${FX.vendorId} and u.email = ${SEED.ownerEmail}`
    expect(member.role).toBe('owner')

    const [lead] = await sql<{ business_id: string | null; client_id: string | null }[]>`select business_id, client_id from inscrivo.leads where place_id = 'fx-place-1'`
    expect(lead).toEqual({ business_id: FX.roofClientId, client_id: FX.roofClientId })

    expect(report.files.copied).toBe(report.files.planned)
    const logo = await admin.storage.from('business-media').download(`${FX.vendorId}/site/logo.png`)
    expect(await logo.data?.text()).toBe('fixture logo.png')
    const upload = await admin.storage.from('booking-uploads').download(`${FX.vendorId}/legacy/orders/inspo.png`)
    expect(upload.error).toBeNull()
  })

  it('a second --apply changes nothing', async () => {
    await sql`update public.catalog_items set name = 'Renamed by owner' where id = ${FX.itemCookies}`
    const report = await runMigration({ ...options, apply: true })
    expect(inserted(report)).toBe(0)
    expect(report.leads.inserted).toBe(0)
    expect(report.files).toMatchObject({ copied: 0, existing: report.files.planned })
    const [cookies] = await sql<{ name: string }[]>`select name from public.catalog_items where id = ${FX.itemCookies}`
    expect(cookies.name).toBe('Renamed by owner')
  })

  it('migrated items are public on the tenant site', async () => {
    const { data } = await anonClient().from('catalog_items').select('name').eq('business_id', FX.roofClientId).order('name')
    expect((data ?? []).map((i) => i.name)).toEqual(['Gutters', 'Inspection', 'Roof Repair'])
  })
})
