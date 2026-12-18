import { describe, expect, it } from 'vitest'
import { parseSite } from './schema'
import { getPrimaryAction, hasGalleryPage } from './nav'
import { messages } from '@/lib/i18n/messages'
import { getEntitlements } from '@/lib/entitlements'

const withSite = (site: unknown) => ({ site: parseSite(site) })

describe('hasGalleryPage', () => {
  it('is off for an empty site, even when catalog photos exist but may not be borrowed', () => {
    expect(hasGalleryPage(withSite({}))).toBe(false)
    expect(hasGalleryPage(withSite({ galleryShowsCatalogPhotos: false }), 4)).toBe(false)
  })

  it('is on with gallery photos, or borrowed catalog photos', () => {
    expect(hasGalleryPage(withSite({ gallery: [{ path: 'b/gallery/a.jpg' }] }))).toBe(true)
    expect(hasGalleryPage(withSite({}), 2)).toBe(true)
  })

  it('counts only complete before/after pairs', () => {
    expect(hasGalleryPage(withSite({ beforeAfter: [{ before: 'b/x.jpg', after: '' }] }))).toBe(false)
    expect(hasGalleryPage(withSite({ beforeAfter: [{ before: 'b/x.jpg', after: 'b/y.jpg' }] }))).toBe(true)
  })
})

describe('getPrimaryAction', () => {
  const m = messages.en
  const entitled = getEntitlements('custom', null)
  const noBooking = getEntitlements('custom', { booking: false })
  const biz = (site: unknown = {}, phone: string | null = '(555) 010-2030', entitlements = entitled, vertical: 'food' | 'beauty' | 'services' | 'other' = 'beauty') => ({
    contact: { email: null, phone },
    site: parseSite(site),
    entitlements,
    vertical,
  })
  const food = (site: unknown = {}, phone: string | null = '(555) 010-2030', entitlements = entitled) => biz(site, phone, entitlements, 'food')
  const order = { href: '/order', label: 'Order now' }
  const call = { href: 'tel:5550102030', label: 'Call us', external: true }
  const contact = { href: '/contact', label: 'Contact' }
  const book = { href: '/book', label: 'Book now' }

  describe('automatic (no CTA chosen)', () => {
    it('books when entitled and something is bookable', () => {
      expect(getPrimaryAction(biz(), m, { bookable: true })).toEqual(book)
    })
    it('keeps call for a business with nothing bookable (food, quotes)', () => {
      expect(getPrimaryAction(biz(), m, { bookable: false })).toEqual(call)
    })
    it('keeps call without the booking entitlement, even with bookable items', () => {
      expect(getPrimaryAction(biz({}, '(555) 010-2030', noBooking), m, { bookable: true })).toEqual(call)
    })
    it('falls back to contact without a phone', () => {
      expect(getPrimaryAction(biz({}, null), m, { bookable: false })).toEqual(contact)
    })
    it('orders when a food business takes pickup orders, even with something bookable', () => {
      expect(getPrimaryAction(food(), m, { bookable: false, orderable: true })).toEqual(order)
      expect(getPrimaryAction(food(), m, { bookable: true, orderable: true })).toEqual(order)
    })
    it('a non-food business that also takes orders keeps booking first, and orders when nothing is bookable', () => {
      expect(getPrimaryAction(biz(), m, { bookable: true, orderable: true })).toEqual(book)
      expect(getPrimaryAction(biz(), m, { bookable: false, orderable: true })).toEqual(order)
    })
    it('a menu-only food business keeps call (nothing orderable)', () => {
      expect(getPrimaryAction(food(), m, { bookable: false, orderable: false })).toEqual(call)
      expect(getPrimaryAction(food(), m, { bookable: false })).toEqual(call)
    })
    it('never orders without the booking entitlement', () => {
      expect(getPrimaryAction(food({}, '(555) 010-2030', noBooking), m, { bookable: false, orderable: true })).toEqual(call)
    })
  })

  describe('chosen by the owner', () => {
    it('book, with a custom label', () => {
      expect(getPrimaryAction(biz({ cta: { kind: 'book', label: 'Reserve' } }), m, { bookable: true })).toEqual({ ...book, label: 'Reserve' })
    })
    it('book with nothing bookable falls back to automatic, without the custom label', () => {
      expect(getPrimaryAction(biz({ cta: { kind: 'book', label: 'Reserve' } }), m, { bookable: false })).toEqual(call)
      expect(getPrimaryAction(biz({ cta: { kind: 'book' } }, '(555) 010-2030', noBooking), m, { bookable: true })).toEqual(call)
    })
    it('book also means ordering, with the custom label', () => {
      expect(getPrimaryAction(food({ cta: { kind: 'book', label: 'Order a cake' } }), m, { bookable: false, orderable: true })).toEqual({ ...order, label: 'Order a cake' })
    })
    it('call, even when booking is available', () => {
      expect(getPrimaryAction(biz({ cta: { kind: 'call' } }), m, { bookable: true })).toEqual(call)
    })
    it('call without a phone falls back to automatic', () => {
      expect(getPrimaryAction(biz({ cta: { kind: 'call' } }, null), m, { bookable: true })).toEqual(book)
      expect(getPrimaryAction(biz({ cta: { kind: 'call' } }, null), m, { bookable: false })).toEqual(contact)
    })
    it('contact, even with a phone and bookable items', () => {
      expect(getPrimaryAction(biz({ cta: { kind: 'contact', label: 'Get a quote' } }), m, { bookable: true })).toEqual({ ...contact, label: 'Get a quote' })
    })
    it('link opens the URL', () => {
      expect(getPrimaryAction(biz({ cta: { kind: 'link', url: 'https://order.example.com', label: 'Order now' } }), m, { bookable: false }))
        .toEqual({ href: 'https://order.example.com', label: 'Order now', external: true })
      expect(getPrimaryAction(biz({ cta: { kind: 'link', url: 'https://order.example.com' } }), m, { bookable: false }).label).toBe('Learn more')
    })
    it('a link without a URL is invalid and dropped by parseSite, so automatic applies', () => {
      expect(parseSite({ cta: { kind: 'link' } }).cta).toBeNull()
      expect(getPrimaryAction(biz({ cta: { kind: 'link' } }), m, { bookable: false })).toEqual(call)
    })
  })

  it('uses the Spanish labels', () => {
    expect(getPrimaryAction(biz(), messages.es, { bookable: true }).label).toBe(messages.es.site.book)
  })
})

describe('site schema (W7 fields)', () => {
  it('defaults hero, cta and order links for existing sites', () => {
    const site = parseSite({ tagline: 'Hi' })
    expect(site.hero).toEqual({ headline: null, subheading: null })
    expect(site.cta).toBeNull()
    expect(site.orderLinks).toEqual({})
  })
  it('keeps valid order links and Linktree, and drops a bad URL without blanking the site', () => {
    const site = parseSite({ tagline: 'Hi', orderLinks: { doordash: 'https://doordash.com/x' }, social: { linktree: 'https://linktr.ee/x' } })
    expect(site.orderLinks).toEqual({ doordash: 'https://doordash.com/x' })
    expect(site.social.linktree).toBe('https://linktr.ee/x')
    const bad = parseSite({ tagline: 'Hi', orderLinks: { toast: 'not a url' } })
    expect(bad.orderLinks).toEqual({})
    expect(bad.tagline).toBe('Hi')
  })
})
