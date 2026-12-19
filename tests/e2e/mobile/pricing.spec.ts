import { expect, test } from '@playwright/test'
import { expectNoHorizontalScroll } from '../helpers'

/**
 * The marketing site's pricing: the three public plans, in both languages, fit on a phone. Their
 * prices are Stripe's (src/lib/billing/catalog.ts); without a usable test key (local runs) each card
 * asks visitors to write instead, and the FAQ names no amount. Either way, never a typed one.
 */
const MARKETING = 'http://localhost:3000'

const cases = [
  { locale: 'en', plans: ['Basic', 'Standard', 'Pro'], popular: 'Most popular', ask: 'Ask us for pricing', faq: 'What does it cost?' },
  { locale: 'es', plans: ['Básico', 'Estándar', 'Pro'], popular: 'El más elegido', ask: 'Pregúntanos el precio', faq: '¿Cuánto cuesta?' },
]

for (const { locale, plans, popular, ask, faq } of cases) {
  test(`pricing shows the three plans (${locale})`, async ({ page, context }) => {
    // The locale store reads localStorage first (the saved sign-in may hold another language), then the cookie
    await page.addInitScript((value) => window.localStorage.setItem('inscrivo-locale', value), locale)
    await context.addCookies([{ name: 'inscrivo-locale', value: locale, url: MARKETING }])
    await page.goto(`${MARKETING}/#pricing`)
    const pricing = page.locator('#pricing')
    await pricing.scrollIntoViewIfNeeded()
    const shown: string[] = []
    for (const plan of plans) {
      const card = pricing.locator('div.rounded-3xl').filter({ has: page.getByText(plan, { exact: true }) })
      await expect(card).toHaveCount(1)
      const price = (await card.getByTestId('plan-price').innerText()).trim()
      // An amount read from Stripe, or the line asking visitors to write: nothing else
      expect(price === ask || /\$\d/.test(price)).toBe(true)
      shown.push(price)
    }
    // The FAQ quotes amounts only when the cards do
    const question = page.getByRole('button', { name: faq })
    await question.scrollIntoViewIfNeeded()
    await question.click()
    const answer = page.locator('#faq').getByText(/^(Three plans|Tres planes)/)
    await expect(answer).toBeVisible()
    expect(/\$\d/.test(await answer.innerText())).toBe(shown.every((p) => p !== ask))
    expect(await answer.innerText()).not.toMatch(/\{\w+\}/)
    await expect(pricing.getByText(popular)).toHaveCount(1)
    await expect(pricing.getByRole('link')).toHaveCount(3)
    await expectNoHorizontalScroll(page)
  })
}
