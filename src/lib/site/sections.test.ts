import { describe, expect, it } from 'vitest'
import { parseSite } from './schema'
import { completePairs, foreignImages, mergeSections, orphanedImages, sectionImagePaths, siteImagePaths, siteSectionsSchema } from './sections'

const B = '11111111-1111-4111-8111-111111111111'
const other = '22222222-2222-4222-8222-222222222222'

const site = parseSite({
  tagline: 'Fresh',
  gallery: [{ path: `${B}/gallery/a.jpg`, caption: 'A' }, { path: `${B}/gallery/b.jpg` }],
  beforeAfter: [{ before: `${B}/gallery/before.jpg`, after: `${B}/gallery/after.jpg` }],
  credentials: [{ type: 'license', label: 'ROC 123', image: `${B}/site/roc.png` }],
  seo: { ogImage: `${B}/site/og.jpg` },
})

describe('image paths', () => {
  it('lists the images of the sections and of the whole site', () => {
    expect(sectionImagePaths(site)).toEqual([`${B}/gallery/a.jpg`, `${B}/gallery/b.jpg`, `${B}/gallery/before.jpg`, `${B}/gallery/after.jpg`, `${B}/site/roc.png`])
    expect(siteImagePaths(site)).toContain(`${B}/site/og.jpg`)
  })

  it('skips empty before/after slots and credentials without a badge', () => {
    expect(sectionImagePaths({ beforeAfter: [{ before: '', after: `${B}/x.jpg`, caption: null }], credentials: [{ type: 'other', label: 'x', detail: null, image: null }] })).toEqual([`${B}/x.jpg`])
  })
})

describe('mergeSections', () => {
  it('replaces only the sections given', () => {
    const merged = mergeSections(site, { reviews: [{ author: 'Ana', rating: 5, text: 'Great', source: 'Google', date: '', url: null }] })
    expect(merged.reviews).toHaveLength(1)
    expect(merged.gallery).toEqual(site.gallery)
    expect(merged.tagline).toBe('Fresh')
  })
})

describe('foreignImages', () => {
  it('rejects new paths outside the business folder', () => {
    expect(foreignImages(B, { gallery: [{ path: `${other}/gallery/x.jpg`, caption: null }] }, site)).toEqual([`${other}/gallery/x.jpg`])
    expect(foreignImages(B, { gallery: [{ path: 'https://evil.example/x.jpg', caption: null }] }, site)).toHaveLength(1)
    expect(foreignImages(B, { gallery: [{ path: `${B}/../${other}/x.jpg`, caption: null }] }, site)).toHaveLength(1)
  })

  it('accepts own paths and paths that were already stored', () => {
    const legacy = parseSite({ gallery: [{ path: 'https://old.example/photo.jpg' }] })
    expect(foreignImages(B, { gallery: [{ path: `${B}/gallery/new.jpg`, caption: null }, { path: 'https://old.example/photo.jpg', caption: 'kept' }] }, legacy)).toEqual([])
  })
})

describe('orphanedImages', () => {
  it('returns removed own files that nothing else uses', () => {
    const before = sectionImagePaths(site)
    const after = mergeSections(site, { gallery: [{ path: `${B}/gallery/b.jpg`, caption: null }], credentials: [] })
    const stillUsed = [...siteImagePaths(after), `${B}/site/roc.png` /* e.g. also the brand logo */]
    expect(orphanedImages(B, before, stillUsed)).toEqual([`${B}/gallery/a.jpg`])
  })

  it('never deletes other businesses’ files or URLs, and lists each path once', () => {
    expect(orphanedImages(B, [`${other}/gallery/a.jpg`, 'https://x.example/a.jpg', `${B}/g/a.jpg`, `${B}/g/a.jpg`], [])).toEqual([`${B}/g/a.jpg`])
  })
})

describe('completePairs', () => {
  it('keeps only pairs with both photos', () => {
    expect(completePairs([{ before: 'a', after: 'b', caption: null }, { before: '', after: 'b', caption: null }, { before: 'a', after: ' ', caption: null }])).toHaveLength(1)
  })
})

describe('siteSectionsSchema', () => {
  it('accepts a subset and rejects keys that belong to other tabs', () => {
    expect(siteSectionsSchema.safeParse({ highlights: [{ title: 'Fast', text: '' }] }).success).toBe(true)
    expect(siteSectionsSchema.safeParse({ tagline: 'x' }).success).toBe(false)
  })

  it('returns only the keys that were sent (no defaults for the others)', () => {
    expect(Object.keys(siteSectionsSchema.parse({ reviews: [] }))).toEqual(['reviews'])
    expect(siteSectionsSchema.parse({ reviews: [{ author: 'A', rating: 5, text: '' }] }).reviews?.[0]).toMatchObject({ source: 'Google', url: null })
  })

  it('allows one rating per platform', () => {
    const rating = (platform: string) => ({ platform, rating: 4.8, reviewCount: 10, url: null })
    expect(siteSectionsSchema.safeParse({ ratings: [rating('google'), rating('yelp')] }).success).toBe(true)
    expect(siteSectionsSchema.safeParse({ ratings: [rating('google'), rating('google')] }).success).toBe(false)
  })

  it('validates ratings and review stars', () => {
    expect(siteSectionsSchema.safeParse({ reviews: [{ author: 'A', rating: 6, text: '' }] }).success).toBe(false)
    expect(siteSectionsSchema.safeParse({ ratings: [{ platform: 'google', rating: 4.8, reviewCount: 120 }] }).success).toBe(true)
  })
})
