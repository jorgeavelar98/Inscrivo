import { expect, test } from '@playwright/test'
import { expectNoHorizontalScroll } from '../helpers'

/** The marketing site's pricing: the three public plans, in both languages, fit on a phone. */
const MARKETING = 'http://localhost:3000'

const cases = [
  { locale: 'en', plans: ['Basic', 'Standard', 'Pro'], popular: 'Most popular' },
  { locale: 'es', plans: ['Básico', 'Estándar', 'Pro'], popular: 'El más elegido' },
]

for (const { locale, plans, popular } of cases) {
  test(`pricing shows the three plans (${locale})`, async ({ page, context }) => {
    // The locale store reads localStorage first (the saved sign-in may hold another language), then the cookie
    await page.addInitScript((value) => window.localStorage.setItem('inscrivo-locale', value), locale)
    await context.addCookies([{ name: 'inscrivo-locale', value: locale, url: MARKETING }])
    await page.goto(`${MARKETING}/#pricing`)
    const pricing = page.locator('#pricing')
    await pricing.scrollIntoViewIfNeeded()
    for (const [i, price] of ['$399', '$699', '$1,199'].entries()) {
      const card = pricing.locator('div.rounded-3xl').filter({ hasText: price })
      await expect(card.getByText(plans[i], { exact: true })).toBeVisible()
    }
    await expect(pricing.getByText(popular)).toHaveCount(1)
    await expect(pricing.getByRole('link')).toHaveCount(3)
    await expectNoHorizontalScroll(page)
  })
}
