import { expect, test } from '@playwright/test'
import { APP, NAILS } from '../helpers'

/** The live preview is desktop-only: on a phone its iframe must not exist, not even hidden. */
for (const tab of ['', '/home', '/content', '/about']) {
  test(`Website${tab || ' (brand)'}: no preview iframe, a link to the real site instead`, async ({ page }) => {
    const previewRequests: string[] = []
    page.on('request', (r) => {
      if (new URL(r.url()).pathname.startsWith('/_preview')) previewRequests.push(r.url())
    })
    await page.goto(`${APP}/${NAILS}/website${tab}`, { waitUntil: 'networkidle' })
    await expect(page.getByText('The live preview shows on a larger screen')).toBeVisible()
    await expect(page.getByRole('link', { name: 'Preview site' })).toHaveAttribute('href', /test-nails/)
    await expect(page.locator('iframe')).toHaveCount(0)
    expect(previewRequests).toEqual([])
  })
}
