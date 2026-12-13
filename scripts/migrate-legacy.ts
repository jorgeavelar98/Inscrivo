/**
 * Moves the old InscrivoSites clients and Preordy vendors into platform businesses.
 *
 *   npm run migrate:legacy                       # dry run: plans, executes, rolls back, reports
 *   npm run migrate:legacy -- --apply            # writes rows and copies files
 *
 * Needs DATABASE_URL (direct Postgres; the legacy schemas aren't exposed over the API),
 * NEXT_PUBLIC_SUPABASE_URL and NEXT_SUPABASE_SECRET_KEY (Storage). Pass them inline, or with
 * `npx tsx --env-file=<file> scripts/migrate-legacy.ts`.
 *
 * Writing anywhere but a local stack also needs --confirm-host=<database host>, so a hosted run is
 * always a deliberate choice. Safe to re-run: it only adds what is missing. See src/lib/legacy/.
 */
import { formatReport, runMigration } from '../src/lib/legacy/run'

function fail(message: string): never {
  console.error(message)
  process.exit(1)
}

async function main() {
  const args = process.argv.slice(2)
  const apply = args.includes('--apply')
  const confirmHost = args.find((a) => a.startsWith('--confirm-host='))?.split('=')[1]
  const unknown = args.filter((a) => a !== '--apply' && !a.startsWith('--confirm-host='))
  if (unknown.length) fail(`Unknown arguments: ${unknown.join(' ')}`)

  const databaseUrl = process.env.DATABASE_URL
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  const serviceKey = process.env.NEXT_SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!databaseUrl || !supabaseUrl || !serviceKey) {
    fail('Set DATABASE_URL, NEXT_PUBLIC_SUPABASE_URL and NEXT_SUPABASE_SECRET_KEY (see the comment at the top of this script).')
  }

  let host: string
  try {
    host = new URL(databaseUrl).hostname
  } catch {
    fail('DATABASE_URL is not a valid URL')
  }
  const local = host === '127.0.0.1' || host === 'localhost'
  if (apply && !local && confirmHost !== host) fail(`Refusing to write to ${host}. Re-run with --confirm-host=${host} to confirm.`)

  console.log(`Database: ${host} (${apply ? 'apply' : 'dry run'})`)
  const report = await runMigration({ databaseUrl, supabaseUrl, serviceKey, apply, log: (line) => console.log(line) })
  console.log(formatReport(report))
}

main().catch((error: unknown) => fail(error instanceof Error ? `Failed, nothing was written: ${error.message}` : String(error)))
