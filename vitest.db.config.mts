import { defineConfig } from 'vitest/config'
import { fileURLToPath } from 'node:url'

// Database tests against the local Supabase stack (`npm run db:start` first): RLS red-team checks
// and concurrency guards. Run with `npm run test:db`.
export default defineConfig({
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)), 'server-only': fileURLToPath(new URL('./tests/server-only-stub.ts', import.meta.url)) } },
  test: {
    include: ['tests/db/**/*.test.ts'],
    environment: 'node',
    testTimeout: 30_000,
    fileParallelism: false,
  },
})
