import { describe, expect, it } from 'vitest'
import { en } from '@/lib/i18n/messages/en'
import type { CatalogCategory, CatalogItem } from './schema'
import {
  catalogPageKind,
  catalogPhotos,
  deltaLabel,
  durationLabel,
  groupCatalog,
  itemActionLabel,
  moveId,
  optionsSummary,
  previewItems,
  previewSample,
  priceLabel,
  uniqueSlug,
} from './present'

const m = en

function item(over: Partial<CatalogItem> & { id: string }): CatalogItem {
  return {
    businessId: 'b',
    categoryId: null,
    slug: over.id,
    kind: 'service',
    bookingMode: 'appointment',
    name: over.id,
    description: null,
    photos: [],
    priceCents: 1000,
    priceType: 'fixed',
    durationMin: 30,
    bufferAfterMin: 0,
    availableWeekdays: null,
    leadTimeMin: null,
    approvalMode: null,
    deposit: null,
    optionGroups: [],
    customFields: [],
    quantityConstraints: { increment: 1, min: 1, max: null },
    tags: [],
    details: null,
    featured: false,
    sort: 0,
    isActive: true,
    isVisible: true,
    archivedAt: null,
    ...over,
  }
}

const cat = (id: string, sort: number, isActive = true): CatalogCategory => ({ id, name: id, description: null, sort, isActive })

describe('groupCatalog', () => {
  const categories = [cat('pedi', 1), cat('mani', 0), cat('hidden', 2, false), cat('empty', 3)]
  const items = [
    item({ id: 'b', categoryId: 'mani', sort: 1 }),
    item({ id: 'a', categoryId: 'mani', sort: 0 }),
    item({ id: 'p', categoryId: 'pedi' }),
    item({ id: 'in-hidden-cat', categoryId: 'hidden' }),
    item({ id: 'unlisted', categoryId: 'mani', isVisible: false }),
    item({ id: 'paused', categoryId: 'mani', isActive: false }),
    item({ id: 'archived', categoryId: 'mani', archivedAt: '2026-01-01T00:00:00Z' }),
    item({ id: 'loose' }),
    item({ id: 'orphan', categoryId: 'deleted-category' }),
  ]

  it('shows visitors only listed items, in category and item order, with uncategorized last', () => {
    const sections = groupCatalog(categories, items, 'public')
    expect(sections.map((s) => [s.category?.id ?? null, s.items.map((i) => i.id)])).toEqual([
      ['mani', ['a', 'b']],
      ['pedi', ['p']],
      [null, ['loose', 'orphan']],
    ])
  })

  it('shows the editor every unarchived item and every category, even empty or hidden ones', () => {
    const sections = groupCatalog(categories, items, 'editor')
    expect(sections.map((s) => s.category?.id ?? null)).toEqual(['mani', 'pedi', 'hidden', 'empty', null])
    expect(sections[0].items.map((i) => i.id)).toEqual(['a', 'paused', 'unlisted', 'b'])
    expect(sections.flatMap((s) => s.items).some((i) => i.id === 'archived')).toBe(false)
  })

  it('breaks sort ties by name', () => {
    const sections = groupCatalog([cat('c', 0)], [item({ id: 'z', name: 'Zeta', categoryId: 'c' }), item({ id: 'y', name: 'Alpha', categoryId: 'c' })], 'public')
    expect(sections[0].items.map((i) => i.name)).toEqual(['Alpha', 'Zeta'])
  })
})

describe('previewItems', () => {
  it('puts featured items first and caps the list', () => {
    const sections = [{ category: null, items: [item({ id: '1' }), item({ id: '2', featured: true }), item({ id: '3' })] }]
    expect(previewItems(sections, 2).map((i) => i.id)).toEqual(['2', '1'])
  })
})

describe('catalogPageKind', () => {
  it('gives food businesses a menu', () => expect(catalogPageKind('food', [])).toBe('menu'))
  it('gives appointment businesses services', () => {
    expect(catalogPageKind('beauty', [item({ id: '1' })])).toBe('services')
    expect(catalogPageKind('services', [])).toBe('services')
  })
  it('switches to a menu when most items are ordered products', () => {
    const items = [item({ id: '1', kind: 'product', bookingMode: 'preorder' }), item({ id: '2', kind: 'product' }), item({ id: '3' })]
    expect(catalogPageKind('other', items)).toBe('menu')
    expect(catalogPageKind('other', items.slice(1))).toBe('services')
  })
})

describe('labels', () => {
  it('formats each price type', () => {
    expect(priceLabel({ priceType: 'fixed', priceCents: 4500 }, m, 'en')).toBe('$45')
    expect(priceLabel({ priceType: 'fixed', priceCents: 4550 }, m, 'en')).toBe('$45.50')
    expect(priceLabel({ priceType: 'starting_at', priceCents: 6000 }, m, 'en')).toBe('from $60')
    expect(priceLabel({ priceType: 'free', priceCents: 0 }, m, 'en')).toBe('Free')
    expect(priceLabel({ priceType: 'quote', priceCents: null }, m, 'en')).toBe('Price on request')
    expect(priceLabel({ priceType: 'fixed', priceCents: null }, m, 'en')).toBe('Price on request')
  })

  it('formats durations', () => {
    expect(durationLabel(45, m)).toBe('45 min')
    expect(durationLabel(60, m)).toBe('1 h')
    expect(durationLabel(90, m)).toBe('1 h 30 min')
    expect(durationLabel(null, m)).toBeNull()
    expect(durationLabel(0, m)).toBeNull()
  })

  it('formats option price changes', () => {
    expect(deltaLabel(1000, 'en')).toBe('+$10')
    expect(deltaLabel(-550, 'en')).toBe('−$5.50')
    expect(deltaLabel(0, 'en')).toBeNull()
  })

  it('summarises options: required groups by name, optional ones as add-ons', () => {
    const groups = [
      { id: 'l', name: 'Length', required: true, minSelect: 1, maxSelect: 1, options: [{ id: 'a', label: 'A', priceDeltaCents: 0, durationDeltaMin: 0 }] },
      { id: 'x', name: 'Extras', required: false, minSelect: 0, maxSelect: null, options: [{ id: 'b', label: 'B', priceDeltaCents: 0, durationDeltaMin: 0 }] },
    ]
    expect(optionsSummary({ optionGroups: groups }, m)).toBe('Choose length · Add-ons available')
    expect(optionsSummary({ optionGroups: [groups[1]] }, m)).toBe('Add-ons available')
    expect(optionsSummary({ optionGroups: [] }, m)).toBeNull()
  })

  it('picks the call to action from the booking mode', () => {
    expect(itemActionLabel({ bookingMode: 'appointment' }, m)).toBe('Book now')
    expect(itemActionLabel({ bookingMode: 'preorder' }, m)).toBe('Order')
    expect(itemActionLabel({ bookingMode: 'quote_request' }, m)).toBe('Request a quote')
    expect(itemActionLabel({ bookingMode: 'display_only' }, m)).toBeNull()
  })
})

describe('uniqueSlug', () => {
  it('slugifies and avoids taken slugs', () => {
    expect(uniqueSlug('Gel Manicure', [])).toBe('gel-manicure')
    expect(uniqueSlug('Gel Manicure', ['gel-manicure'])).toBe('gel-manicure-2')
    expect(uniqueSlug('Gel Manicure', ['gel-manicure', 'gel-manicure-2'])).toBe('gel-manicure-3')
    expect(uniqueSlug('Crème brûlée', [])).toBe('creme-brulee')
  })
  it('falls back when the name has no usable characters', () => {
    expect(uniqueSlug('★★★', [])).toBe('item')
    expect(uniqueSlug('★', ['item'])).toBe('item-2')
  })
  it('stays within the length limit', () => {
    const long = 'a'.repeat(100)
    expect(uniqueSlug(long, [])).toHaveLength(70)
    expect(uniqueSlug(long, ['a'.repeat(70)]).length).toBeLessThanOrEqual(70)
  })
})

describe('moveId', () => {
  it('swaps with the neighbour and stops at the ends', () => {
    expect(moveId(['a', 'b', 'c'], 'b', -1)).toEqual(['b', 'a', 'c'])
    expect(moveId(['a', 'b', 'c'], 'b', 1)).toEqual(['a', 'c', 'b'])
    expect(moveId(['a', 'b', 'c'], 'a', -1)).toEqual(['a', 'b', 'c'])
    expect(moveId(['a', 'b', 'c'], 'c', 1)).toEqual(['a', 'b', 'c'])
    expect(moveId(['a'], 'x', 1)).toEqual(['a'])
  })
})

describe('catalogPhotos', () => {
  it('collects every listed item photo with the item name as caption', () => {
    const sections = [{ category: null, items: [item({ id: 'a', name: 'Cake', photos: [{ path: 'b/1.jpg', alt: null }, { path: 'b/2.jpg', alt: null }] }), item({ id: 'b' })] }]
    expect(catalogPhotos(sections)).toEqual([{ path: 'b/1.jpg', caption: 'Cake' }, { path: 'b/2.jpg', caption: 'Cake' }])
  })
})

describe('previewSample', () => {
  it('uses the first featured item', () => {
    const sections = groupCatalog([], [item({ id: 'a', sort: 0 }), item({ id: 'b', sort: 1, featured: true, durationMin: 45, priceCents: 4500 })], 'public')
    expect(previewSample(sections, 'beauty', m, 'en')).toEqual({ name: 'b', meta: '45 min · $45', action: m.site.book })
  })

  it('leaves out a missing duration and the button of a display-only item', () => {
    const sections = groupCatalog([], [item({ id: 'cake', durationMin: null, bookingMode: 'display_only', priceType: 'quote' })], 'public')
    expect(previewSample(sections, 'food', m, 'en')).toEqual({ name: 'cake', meta: m.common.priceOnRequest, action: null })
  })

  it('falls back to a sample for the vertical', () => {
    expect(previewSample([], 'food', m, 'en')).toEqual({ ...m.website.sampleItem.food, action: m.site.order })
    expect(previewSample([], 'services', m, 'en')).toEqual({ ...m.website.sampleItem.services, action: m.site.book })
  })
})
