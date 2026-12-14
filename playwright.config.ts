import { defineConfig } from '@playwright/test'
import { OWNER_STATE } from './tests/e2e/helpers'

/**
 * Browser tests on phone and desktop viewports (`npm run test:e2e`). They need the local Supabase
 * stack with seed data (`npm run db:start`, `npm run db:reset`) and use the installed Google Chrome
 * (channel 'chrome'), so no browser download is needed. A running `npm run dev` is reused.
 * The setup project signs in as the seeded owner and adds the orders and bookings the tests open;
 * the teardown project removes them.
 */
const phone = (width: number, height: number) => ({
  channel: 'chrome',
  viewport: { width, height },
  isMobile: true,
  hasTouch: true,
  storageState: OWNER_STATE,
})

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: true,
  workers: 2,
  reporter: [['list']],
  use: { trace: 'retain-on-failure' },
  webServer: {
    command: 'npm run dev',
    url: 'http://localhost:3000',
    reuseExistingServer: true,
    timeout: 120_000,
  },
  projects: [
    { name: 'setup', testMatch: /global\.setup\.ts/, teardown: 'teardown', use: { channel: 'chrome' } },
    { name: 'teardown', testMatch: /global\.teardown\.ts/ },
    { name: 'phone-360', testMatch: /mobile\/.*\.spec\.ts/, dependencies: ['setup'], use: phone(360, 740) },
    { name: 'phone-390', testMatch: /mobile\/.*\.spec\.ts/, dependencies: ['setup'], use: phone(390, 844) },
    {
      name: 'desktop',
      testMatch: /desktop\/.*\.spec\.ts/,
      dependencies: ['setup'],
      use: { channel: 'chrome', viewport: { width: 1440, height: 900 }, storageState: OWNER_STATE },
    },
  ],
})
