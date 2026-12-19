import { expect, test as base, type Page } from '@playwright/test'
import path from 'node:path'
import { localEnv } from '../db/local'
import { mailpitCode } from './helpers'

/**
 * /ops specs run against a second dev server whose OPERATOR_EMAILS includes owner@example.com
 * (OPS_URL). The seeded owner signs in there once per worker, and every test reuses that session:
 * each sign-in sends an email, and the local auth server allows only so many an hour.
 */
export const OPS = process.env.OPS_URL ?? ''

export async function signInToOps(page: Page) {
  await page.goto(`${OPS}/ops/login?next=/ops`)
  // A code emailed to the same address moments ago must not count
  const since = Date.now()
  await page.getByLabel(/email/i).first().fill('owner@example.com')
  await page.getByRole('button', { name: 'Email me a sign-in link' }).click()
  await page.getByLabel('6-digit code').fill(await mailpitCode(localEnv().mailpitUrl, 'owner@example.com', since, 0))
  await page.getByRole('button', { name: 'Verify code' }).click()
  await expect(page).toHaveURL(`${OPS}/ops`)
}

export const opsTest = base.extend<object, { opsState: string }>({
  storageState: ({ opsState }, provide) => provide(opsState),
  opsState: [
    async ({ browser }, provide, workerInfo) => {
      const file = path.join(workerInfo.project.outputDir, `.ops-auth-${workerInfo.workerIndex}.json`)
      if (!OPS) return provide(file)
      const page = await browser.newPage({ storageState: { cookies: [], origins: [] } })
      await signInToOps(page)
      await page.context().storageState({ path: file })
      await page.close()
      await provide(file)
    },
    { scope: 'worker' },
  ],
})
