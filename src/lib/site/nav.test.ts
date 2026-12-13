import { describe, expect, it } from 'vitest'
import { parseSite } from './schema'
import { hasGalleryPage } from './nav'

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
