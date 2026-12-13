import { describe, expect, it } from 'vitest'
import { brandSchema } from '@/lib/branding/schema'
import { bookingSettingsSchema } from '@/lib/booking/settings'
import { siteSchema } from '@/lib/site/schema'
import { itemInputSchema } from '@/lib/catalog/schema'
import { FX, legacyFixture } from './fixtures'
import { bookingReference, planMigration, type BusinessPlan } from './plan'
import { stableUuid } from './parse'

const plan = planMigration(legacyFixture())
const bySlug = (slug: string) => plan.businesses.find((b) => b.business.slug === slug) as BusinessPlan
const bakery = bySlug('fx-cheesecake')
const roofing = bySlug('fx-roofing')
const cafe = bySlug('fx-cafe')
const item = (b: BusinessPlan, name: string) => b.items.find((i) => i.name === name)!

describe('planMigration: businesses', () => {
  it('merges a client and a vendor with the same slug into one business with the vendor id', () => {
    expect(plan.businesses).toHaveLength(3)
    expect(bakery.business.id).toBe(FX.vendorId)
    expect(bakery.source).toEqual({ clientId: FX.bakeryClientId, vendorId: FX.vendorId })
    expect(roofing.business.id).toBe(FX.roofClientId)
    expect(bakery.business.vertical).toBe('food')
    expect(roofing.business.vertical).toBe('services')
  })

  it('is deterministic, so re-running finds the same rows', () => {
    const again = planMigration(legacyFixture())
    expect(again).toEqual(plan)
  })

  it('takes the brand from the InscrivoSites theme, with media moved to the business folder', () => {
    const brand = brandSchema.parse(bakery.business.brand)
    expect(brand.palette.primary).toBe('#b45309')
    expect(brand.palette.surface).toBe('#fef3c7')
    expect(brand.fonts.heading).toBe('Playfair Display')
    expect(brand.logo).toBe(`${FX.vendorId}/site/logo.png`)
    expect(brand.heroImage).toBe(`${FX.vendorId}/site/hero.jpg`)
  })

  it('falls back to a preset brand when there is no theme', () => {
    expect(() => brandSchema.parse(cafe.business.brand)).not.toThrow()
  })

  it('builds valid site content: social links, gallery files, SEO', () => {
    const site = siteSchema.parse(bakery.business.site)
    expect(site.tagline).toBe('Cheesecake by the slice')
    expect(site.social.instagram).toBe('https://www.instagram.com/fxcheesecake')
    expect(site.social.website).toBe('https://linktr.ee/fxcheesecake')
    expect(site.gallery.map((g) => g.path)).toEqual([`${FX.vendorId}/site/gallery-1.jpg`, `${FX.vendorId}/site/gallery-2.jpg`])
    expect(site.seo.title).toBe('FX Cheesecake')
  })

  it('parses contact, address and opening hours', () => {
    expect(bakery.business.contact).toEqual({ email: 'hello@fx-cheesecake.test', phone: '(209) 555-0100' })
    expect(bakery.business.address).toMatchObject({ line1: '123 Main St', city: 'Modesto', state: 'CA', postalCode: '95354' })
    expect(bakery.hours).toEqual([{ weekday: 6, start: '09:00', end: '15:00' }])
    expect(cafe.hours).toEqual([{ weekday: 1, start: '07:00', end: '15:00' }])
  })

  it('maps Preordy rules into booking settings', () => {
    const settings = bookingSettingsSchema.parse(bakery.business.booking_settings)
    expect(settings.approval).toBe('manual')
    expect(settings.maxDaysAhead).toBe(60)
    expect(settings.preorderLeadTimeMin).toBe(2 * 24 * 60)
    expect(settings.deposit).toEqual({ type: 'percent', value: 50 })
    expect(settings.payments.zelle).toMatchObject({ enabled: true, handle: '209-555-0100' })
    expect(settings.policies.map((p) => p.title)).toEqual(['Pickup'])
    expect(plan.warnings.some((w) => w.includes('defaulted to 50%'))).toBe(true)
  })

  it('keeps Preordy members and adds InscrivoSites owners that have an account', () => {
    expect(bakery.members).toEqual([{ id: FX.memberId, business_id: FX.vendorId, user_id: FX.ownerUserId, role: 'owner' }])
    expect(roofing.members).toEqual([])
    expect(plan.warnings.some((w) => w.includes('nobody@example.com'))).toBe(true)
    expect(bakery.business.created_by).toBe(FX.ownerUserId)
    expect(bakery.staff.member_id).toBe(FX.memberId)
    expect(bakery.staff.name).toBe('Ana Baker')
  })

  it('normalizes the custom domain into an unverified primary domain', () => {
    expect(bakery.domains).toEqual([
      { id: stableUuid(FX.vendorId, 'domain', 'fx-cheesecake.test'), business_id: FX.vendorId, hostname: 'fx-cheesecake.test', kind: 'custom', is_primary: true, verified_at: null },
    ])
    expect(roofing.domains).toEqual([])
  })
})

describe('planMigration: catalog', () => {
  it('keeps Preordy categories and items with their ids, converting dollars to cents', () => {
    expect(bakery.categories.slice(0, 2).map((c) => [c.id, c.name, c.is_active])).toEqual([
      [FX.catCustom, 'Custom Cakes', false],
      [FX.catBaked, 'Baked Goods', true],
    ])
    const cake = item(bakery, 'Cheesecake')
    expect(cake.id).toBe(FX.itemCheesecake)
    expect(cake).toMatchObject({ booking_mode: 'preorder', kind: 'product', price_type: 'starting_at', price_cents: 5000, approval_mode: 'auto', slug: 'cheesecake' })
    expect(cake.deposit).toEqual({ type: 'full', value: 0 })
    expect(cake.photos).toEqual([{ path: `${FX.vendorId}/storefront/items/cheesecake.jpg`, alt: null }])
    expect(cake.quantity_constraints).toEqual({ increment: 1, min: 1, max: 4 })
  })

  it('converts option groups and copies attached category groups into the item', () => {
    const groups = item(bakery, 'Cheesecake').option_groups as { id: string; name: string; options: { priceDeltaCents: number }[] }[]
    expect(groups.map((g) => g.name)).toEqual(['Flavor', 'Toppings'])
    expect(groups[0].options.map((o) => o.priceDeltaCents)).toEqual([0, 550])
    expect(groups[1].options[0].priceDeltaCents).toBe(300)
    expect(bakery.templates).toHaveLength(1)
    expect(bakery.templates[0]).toMatchObject({ id: FX.templateId, category_id: FX.catBaked })
  })

  it('keeps custom fields that fit the platform schema', () => {
    const fields = item(bakery, 'Cheesecake').custom_fields as { id: string }[]
    expect(fields.map((f) => f.id)).toEqual(['msg'])
  })

  it('treats a Preordy item without a price as price on request', () => {
    expect(item(bakery, 'Cookies')).toMatchObject({ price_type: 'quote', price_cents: null })
  })

  it('adds InscrivoSites entries that Preordy does not have, matching categories by name', () => {
    expect(bakery.items.filter((i) => i.name === 'Cheesecake')).toHaveLength(1)
    const brownies = item(bakery, 'Brownie Box')
    expect(brownies).toMatchObject({ category_id: FX.catBaked, booking_mode: 'preorder', price_cents: 1800, price_type: 'fixed' })
    expect(brownies.photos).toEqual([{ path: `${FX.vendorId}/site/brownies.jpg`, alt: null }])
    const drinks = bakery.categories.find((c) => c.name === 'Drinks')!
    expect(drinks.id).toBe(stableUuid(FX.vendorId, 'category', 'drinks'))
    expect(item(bakery, 'Cold Brew')).toMatchObject({ category_id: drinks.id, price_cents: 450 })
  })

  it('makes quote-priced services quote requests and fixed-price ones display only', () => {
    expect(item(roofing, 'Roof Repair')).toMatchObject({ booking_mode: 'quote_request', kind: 'service', price_type: 'quote', price_cents: null, slug: 'roof-repair' })
    expect((item(roofing, 'Roof Repair').details as { overview?: string }).overview).toBe('We fix leaks.')
    expect(item(roofing, 'Inspection')).toMatchObject({ booking_mode: 'display_only', price_type: 'fixed', price_cents: 15000 })
    expect(plan.warnings.some((w) => w.includes('"Ask us"'))).toBe(true)
    expect(plan.warnings.some((w) => w.includes('Custom quote'))).toBe(false)
  })

  it('keeps range prices as "from" with the original text in the description', () => {
    const latte = item(cafe, 'Latte')
    expect(latte).toMatchObject({ booking_mode: 'display_only', kind: 'product', price_type: 'starting_at', price_cents: 500 })
    expect(latte.description).toBe('$5 - $6')
    expect(item(cafe, 'Drip').price_cents).toBe(300)
  })

  it('produces items the catalog editor accepts', () => {
    for (const b of plan.businesses) {
      for (const i of b.items) {
        const result = itemInputSchema.safeParse({
          categoryId: i.category_id ?? null,
          name: i.name,
          kind: i.kind,
          description: i.description ?? '',
          photos: i.photos,
          bookingMode: i.booking_mode,
          priceType: i.price_type,
          priceCents: i.price_cents ?? null,
          durationMin: i.duration_min ?? null,
          bufferAfterMin: 0,
          optionGroups: i.option_groups ?? [],
          customFields: i.custom_fields ?? [],
          quantityConstraints: i.quantity_constraints ?? undefined,
          isActive: i.is_active ?? true,
          isVisible: true,
          featured: i.featured ?? false,
          staffIds: [],
        })
        expect(result.success, `${b.business.slug}/${i.name}: ${result.error?.message}`).toBe(true)
      }
      expect(new Set(b.items.map((i) => i.slug)).size).toBe(b.items.length)
    }
  })
})

describe('planMigration: schedule and orders', () => {
  it('turns recurring windows into pickup windows and blocked dates into local whole days', () => {
    expect(bakery.pickupWindows).toEqual([
      { id: FX.windowSat, business_id: FX.vendorId, weekday: 6, start_time: '09:00:00', end_time: '12:00:00', capacity: 10, is_active: true },
      { id: FX.windowSun, business_id: FX.vendorId, weekday: 0, start_time: '10:00:00', end_time: '11:00:00', capacity: null, is_active: false },
    ])
    expect(bakery.timeOff[0]).toMatchObject({ id: FX.blockedId, starts_at: '2026-12-25T08:00:00.000Z', ends_at: '2026-12-26T08:00:00.000Z', reason: 'Holiday' })
    expect(plan.oneOffWindowsSkipped).toBe(2)
  })

  it('creates one customer per email and links known users', () => {
    expect(bakery.customers).toEqual([
      { id: stableUuid(FX.vendorId, 'customer', 'pat@example.test'), business_id: FX.vendorId, name: 'Pat Customer', email: 'pat@example.test', phone: '+12095550199', user_id: FX.customerUserId },
    ])
  })

  it('keeps order ids and maps status, pickup and pricing to cents', () => {
    const [pending, approved] = bakery.bookings
    expect(bakery.bookings).toHaveLength(2)
    expect(plan.warnings.some((w) => w.includes(FX.orderNoContact))).toBe(true)

    expect(pending).toMatchObject({
      id: FX.orderPending,
      reference: 'P-4F6A7B8C',
      type: 'preorder',
      status: 'pending',
      pickup_window_id: FX.windowSat,
      local_date: '2026-12-19',
      quantity: 1,
      item_id: FX.itemCheesecake,
      customer_notes: 'No nuts please',
    })
    expect(pending.pricing_snapshot).toMatchObject({ subtotalCents: 5550, totalCents: 5550, depositCents: 2775, balanceCents: 2775 })
    const answers = pending.answers as { fieldId: string; value: string }[]
    expect(answers.find((a) => a.fieldId === 'inspo')?.value).toBe(`${FX.vendorId}/legacy/orders/inspo.png`)

    expect(approved).toMatchObject({ status: 'confirmed', pickup_window_id: null, local_date: '2026-12-20', quantity: 2, price_adjustment_cents: -500, adjustment_note: 'Loyalty discount', internal_notes: 'See you Saturday', confirmed_at: '2026-12-02T00:00:00Z' })
    expect(approved.customer_id).toBe(pending.customer_id)
    expect(approved.audit).toEqual([{ at: '2026-12-02T00:00:00Z', actor: 'owner', action: 'approved' }])
  })

  it('builds a short, readable reference from the order id, longer only on a clash', () => {
    expect(bookingReference('4f6a7b8c-9d0e-4f1a-8b2c-3d4e5f6a7b8c')).toBe('P-4F6A7B8C')
    expect(bookingReference('4f6a7b8c-9d0e-4f1a-8b2c-3d4e5f6a7b8c', new Set(['P-4F6A7B8C']))).toBe('P-4F6A7B8C9D')
    expect(bakery.bookings.map((b) => b.reference)).toEqual(['P-4F6A7B8C', 'P-4F6A7B8C9D'])
  })
})

describe('planMigration: files and leads', () => {
  it('copies only this business’s files, into its folders', () => {
    const copies = bakery.copies.map((c) => `${c.from.bucket}/${c.from.path} -> ${c.to.bucket}/${c.to.path}`)
    expect(copies).toContain(`fx-cheesecake/logo.png -> business-media/${FX.vendorId}/site/logo.png`)
    expect(copies).toContain(`storefront-assets/${FX.vendorId}/items/cheesecake.jpg -> business-media/${FX.vendorId}/storefront/items/cheesecake.jpg`)
    expect(copies).toContain(`order-attachments/${FX.vendorId}/orders/inspo.png -> booking-uploads/${FX.vendorId}/legacy/orders/inspo.png`)
    expect(copies.some((c) => c.includes('other-vendor'))).toBe(false)
    expect(cafe.copies).toEqual([])
  })

  it('skips files the new buckets would reject, with a warning', () => {
    expect(roofing.copies).toEqual([])
    expect(plan.warnings).toContain('fx-roofing: fx-roofing/media-service-area-1.json is not an image or PDF; not copied')
  })

  it('points leads at the business made from their client', () => {
    expect(plan.leads).toEqual([{ placeId: 'fx-place-1', businessId: FX.roofClientId }])
  })
})
