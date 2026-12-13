/**
 * Reads the legacy rows, plans the migration (./plan.ts) and writes it. Node-only: used by
 * scripts/migrate-legacy.ts and tests/db/migrate-legacy.test.ts, never by the app.
 *
 *   * One transaction for every database write. A dry run executes every insert (so constraint
 *     problems surface) and then rolls back.
 *   * Idempotent: rows keep legacy or deterministic ids and inserts use ON CONFLICT DO NOTHING,
 *     so a second run inserts nothing and leaves edits made since then alone.
 *   * Files are copied (never moved) before the commit; ones already at the destination are kept.
 */
import postgres from 'postgres'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { planMigration, type BusinessPlan, type MigrationPlan } from './plan'
import { SOURCE_BUCKETS, type MediaCopy } from './media'
import type { LegacySnapshot } from './types'

type Sql = postgres.Sql | postgres.TransactionSql
type Row = Record<string, unknown>

export interface MigrationOptions {
  databaseUrl: string
  supabaseUrl: string
  serviceKey: string
  apply: boolean
  log?: (line: string) => void
  /** Legacy rows read elsewhere (e.g. a dry run of hosted data against a local database) */
  snapshot?: LegacySnapshot
}

export interface TableCount {
  planned: number
  inserted: number
}

export interface MigrationReport {
  applied: boolean
  businesses: { slug: string; id: string; tables: Record<string, TableCount> }[]
  leads: TableCount
  files: { planned: number; copied: number; existing: number }
  warnings: string[]
}

class DryRunRollback extends Error {}

// ── Reading ─────────────────────────────────────────────────────────────────────────────────────

async function rows<T>(sql: Sql, table: string, where = 'true'): Promise<T[]> {
  const [{ exists }] = await sql<{ exists: boolean }[]>`select to_regclass(${table}) is not null as exists`
  if (!exists) return []
  const result = await sql.unsafe<{ r: T }[]>(`select to_jsonb(t) as r from ${table} t where ${where}`)
  return result.map((x) => x.r)
}

export async function listBucket(storage: SupabaseClient['storage'], bucket: string, prefix = ''): Promise<string[]> {
  const files: string[] = []
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await storage.from(bucket).list(prefix, { limit: 1000, offset, sortBy: { column: 'name', order: 'asc' } })
    if (error) throw new Error(`Listing ${bucket}/${prefix}: ${error.message}`)
    for (const entry of data) {
      const path = prefix ? `${prefix}/${entry.name}` : entry.name
      // Folders have no id; skip the placeholder some uploaders leave behind
      if (entry.id === null) files.push(...(await listBucket(storage, bucket, path)))
      else if (entry.name !== '.emptyFolderPlaceholder') files.push(path)
    }
    if (data.length < 1000) return files
  }
}

export async function readSnapshot(sql: Sql, storage: SupabaseClient['storage']): Promise<LegacySnapshot> {
  const [clients, hosting, vendors, vendorMembers, categories, items, categoryOptionGroups, recurringWindows, blockedDates, orders, leads, users] =
    await Promise.all([
      rows<LegacySnapshot['clients'][number]>(sql, 'legacy_inscrivo.clients'),
      rows<LegacySnapshot['hosting'][number]>(sql, 'legacy_inscrivo.client_hosting'),
      rows<LegacySnapshot['vendors'][number]>(sql, 'legacy_preordy.vendors'),
      rows<LegacySnapshot['vendorMembers'][number] & { status?: string }>(sql, 'legacy_preordy.vendor_members', 'user_id is not null'),
      rows<LegacySnapshot['categories'][number]>(sql, 'legacy_preordy.categories'),
      rows<LegacySnapshot['items'][number]>(sql, 'legacy_preordy.items'),
      rows<LegacySnapshot['categoryOptionGroups'][number]>(sql, 'legacy_preordy.category_option_groups'),
      rows<LegacySnapshot['recurringWindows'][number]>(sql, 'legacy_preordy.recurring_pickup_windows'),
      rows<LegacySnapshot['blockedDates'][number]>(sql, 'legacy_preordy.blocked_dates'),
      rows<LegacySnapshot['orders'][number]>(sql, 'legacy_preordy.orders'),
      rows<LegacySnapshot['leads'][number]>(sql, 'inscrivo.leads', 'client_id is not null'),
      sql<{ id: string; email: string | null }[]>`select id, email from auth.users`,
    ])
  const oneOff = (await rows<Row>(sql, 'legacy_preordy.pickup_windows')).length

  const { data: buckets, error } = await storage.listBuckets()
  if (error) throw new Error(`Listing buckets: ${error.message}`)
  const wanted = new Set<string>([...clients.map((c) => c.slug), SOURCE_BUCKETS.storefront, SOURCE_BUCKETS.attachments])
  const bucketFiles: Record<string, string[]> = {}
  for (const b of buckets.filter((b) => wanted.has(b.name))) bucketFiles[b.name] = await listBucket(storage, b.name)

  return {
    clients: clients.map((c) => ({ ...c, owner_emails: c.owner_emails ?? [], config: c.config ?? {} })),
    hosting,
    vendors,
    vendorMembers: vendorMembers.filter((m) => (m.status ?? 'active') === 'active'),
    categories,
    items,
    categoryOptionGroups,
    recurringWindows,
    oneOffWindowCount: oneOff,
    blockedDates,
    orders,
    leads: leads.map((l) => ({ place_id: l.place_id, client_id: l.client_id })),
    users: [...users],
    bucketFiles,
  }
}

// ── Writing ─────────────────────────────────────────────────────────────────────────────────────

/**
 * Inserts each row with only the columns it names (the rest keep their defaults). A row whose id
 * already exists was migrated before and is left alone. Any other conflict (a slug, a booking
 * reference, a hostname) would silently drop data, so it fails the run unless `onOtherConflict`
 * says how to handle it.
 */
async function insert(
  tx: Sql,
  table: string,
  list: Row[],
  onOtherConflict: 'fail' | 'resolved-later' | ((row: Row) => void) = 'fail',
): Promise<TableCount> {
  let inserted = 0
  for (const row of list) {
    const cols = Object.keys(row).filter((k) => row[k] !== undefined)
    const result = await tx`
      insert into ${tx(table)} (${tx(cols)})
      select ${tx(cols)} from jsonb_populate_record(null::${tx(table)}, ${tx.json(row as postgres.JSONValue)}::jsonb)
      on conflict do nothing`
    inserted += result.count
    if (result.count || onOtherConflict === 'resolved-later' || typeof row.id !== 'string') continue
    const [exists] = await tx`select 1 from ${tx(table)} where id = ${row.id}`
    if (exists) continue
    if (onOtherConflict === 'fail') throw new Error(`${table} row ${row.id} conflicts with an existing row (same slug, reference or name?)`)
    onOtherConflict(row)
  }
  return { planned: list.length, inserted }
}

async function assertSlugFree(tx: Sql, b: BusinessPlan) {
  const [live] = await tx<{ id: string }[]>`select id from public.businesses where slug = ${b.business.slug}`
  const [old] = await tx<{ business_id: string }[]>`select business_id from public.business_slug_history where old_slug = ${b.business.slug}`
  const owner = live?.id ?? old?.business_id
  if (owner && owner !== b.business.id) {
    throw new Error(`Slug "${b.business.slug}" already belongs to another business (${owner}). Rename one of them, then re-run.`)
  }
}

async function writeBusiness(tx: Sql, b: BusinessPlan, warnings: string[]): Promise<Record<string, TableCount>> {
  const id = b.business.id
  await assertSlugFree(tx, b)
  const t: Record<string, TableCount> = {}
  t.businesses = await insert(tx, 'public.businesses', [b.business])
  t.business_members = await insert(tx, 'public.business_members', b.members, 'resolved-later')

  // Existing memberships may have other ids: point the staff row at whichever row exists
  const members = await tx<{ id: string; user_id: string }[]>`select id, user_id from public.business_members where business_id = ${id}`
  const plannedOwner = b.members.find((m) => m.id === b.staff.member_id)
  const memberId = plannedOwner ? (members.find((m) => m.user_id === plannedOwner.user_id)?.id ?? null) : null
  t.staff = await insert(tx, 'public.staff', [{ ...b.staff, member_id: memberId }])

  const [{ count: hourRows }] = await tx<{ count: number }[]>`select count(*)::int as count from public.schedules where business_id = ${id} and staff_id is null`
  t.schedules = hourRows
    ? { planned: b.hours.length, inserted: 0 }
    : await insert(tx, 'public.schedules', b.hours.map((h) => ({ business_id: id, staff_id: null, weekday: h.weekday, start_time: h.start, end_time: h.end })))

  t.domains = await insert(tx, 'public.domains', b.domains, (d) => warnings.push(`${b.business.slug}: domain ${d.hostname} is already used by another business; not added`))
  t.catalog_categories = await insert(tx, 'public.catalog_categories', b.categories)
  t.option_group_templates = await insert(tx, 'public.option_group_templates', b.templates)
  t.catalog_items = await insert(tx, 'public.catalog_items', b.items)
  t.pickup_windows = await insert(tx, 'public.pickup_windows', b.pickupWindows)
  t.time_off = await insert(tx, 'public.time_off', b.timeOff)
  t.customers = await insert(tx, 'public.customers', b.customers, 'resolved-later')

  // A customer may already exist under another id (same email or phone): use that one
  const customerIds = new Map<string, string>()
  for (const c of b.customers) {
    const [found] = await tx<{ id: string }[]>`
      select id from public.customers
      where business_id = ${id} and ((${c.email ?? null}::text is not null and email = ${c.email ?? null}) or (${c.phone ?? null}::text is not null and phone = ${c.phone ?? null}))
      order by (id = ${c.id}) desc limit 1`
    if (found) customerIds.set(c.id, found.id)
  }
  t.bookings = await insert(tx, 'public.bookings', b.bookings.map((bk) => ({ ...bk, customer_id: customerIds.get(bk.customer_id) ?? bk.customer_id })))
  return t
}

async function copyFiles(storage: SupabaseClient['storage'], copies: MediaCopy[], log: (s: string) => void) {
  let copied = 0
  let existing = 0
  for (const { from, to } of copies) {
    const { data: blob, error: readError } = await storage.from(from.bucket).download(from.path)
    if (readError || !blob) throw new Error(`Downloading ${from.bucket}/${from.path}: ${readError?.message ?? 'no data'}`)
    const { error } = await storage.from(to.bucket).upload(to.path, blob, { upsert: false, contentType: blob.type || undefined })
    if (!error) copied++
    else if (/exists|duplicate/i.test(error.message)) existing++
    else throw new Error(`Uploading ${to.bucket}/${to.path}: ${error.message}`)
  }
  log(`Files: ${copied} copied, ${existing} already there`)
  return { copied, existing }
}

export async function runMigration(options: MigrationOptions): Promise<MigrationReport & { plan: MigrationPlan }> {
  const log = options.log ?? (() => {})
  const sql = postgres(options.databaseUrl, { max: 1, onnotice: () => {} })
  const storage = createClient(options.supabaseUrl, options.serviceKey, { auth: { persistSession: false } }).storage
  try {
    const snapshot = options.snapshot ?? (await readSnapshot(sql, storage))
    log(`Read ${snapshot.clients.length} InscrivoSites clients, ${snapshot.vendors.length} Preordy vendors, ${snapshot.orders.length} orders`)
    const plan = planMigration(snapshot)
    const report: MigrationReport = {
      applied: false,
      businesses: [],
      leads: { planned: plan.leads.length, inserted: 0 },
      files: { planned: plan.businesses.reduce((n, b) => n + b.copies.length, 0), copied: 0, existing: 0 },
      warnings: [...plan.warnings],
    }

    try {
      await sql.begin(async (tx) => {
        for (const b of plan.businesses) {
          report.businesses.push({ slug: b.business.slug, id: b.business.id, tables: await writeBusiness(tx, b, report.warnings) })
        }
        for (const lead of plan.leads) {
          const result = await tx`
            update inscrivo.leads set business_id = ${lead.businessId}
            where place_id = ${lead.placeId} and business_id is distinct from ${lead.businessId}`
          report.leads.inserted += result.count
        }
        if (!options.apply) throw new DryRunRollback()
        // Copy before committing: a failed copy rolls the rows back, and a re-run resumes
        Object.assign(report.files, await copyFiles(storage, plan.businesses.flatMap((b) => b.copies), log))
      })
      report.applied = true
    } catch (error) {
      if (!(error instanceof DryRunRollback)) throw error
    }
    return { ...report, plan }
  } finally {
    await sql.end()
  }
}

export function formatReport(report: MigrationReport): string {
  const lines = [report.applied ? 'Applied.' : 'Dry run: nothing was written (pass --apply to write).', '']
  for (const b of report.businesses) {
    lines.push(`${b.slug} (${b.id})`)
    for (const [table, c] of Object.entries(b.tables)) {
      if (c.planned) lines.push(`  ${table.padEnd(24)} ${String(c.inserted).padStart(4)} new of ${c.planned}`)
    }
  }
  lines.push('', `Leads repointed: ${report.leads.inserted} of ${report.leads.planned}`)
  lines.push(report.applied ? `Files: ${report.files.copied} copied, ${report.files.existing} already there, of ${report.files.planned}` : `Files to copy: ${report.files.planned}`)
  if (report.warnings.length) lines.push('', 'Warnings:', ...report.warnings.map((w) => `  - ${w}`))
  return lines.join('\n')
}
