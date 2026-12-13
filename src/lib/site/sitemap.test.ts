import { describe, expect, it } from 'vitest'
import { robotsTxt, sitemapEntries, sitemapXml } from './sitemap'

const item = (slug: string, overrides: Record<string, unknown> = {}) => ({ slug, isActive: true, isVisible: true, archivedAt: null, ...overrides })

describe('sitemapEntries', () => {
  it('lists the nav pages and publicly listed items, on the canonical origin', () => {
    const entries = sitemapEntries({
      origin: 'https://acme.example/',
      pages: ['/', '/services', '/about', '/contact'],
      catalog: 'services',
      items: [item('gel'), item('hidden', { isVisible: false }), item('off', { isActive: false }), item('old', { archivedAt: '2026-01-01' })],
      lastModified: '2026-12-13T00:00:00.000Z',
    })
    expect(entries.map((e) => e.url)).toEqual([
      'https://acme.example/',
      'https://acme.example/services',
      'https://acme.example/about',
      'https://acme.example/contact',
      'https://acme.example/services/gel',
    ])
    expect(entries[0]).toMatchObject({ priority: 1, lastModified: '2026-12-13T00:00:00.000Z' })
  })

  it('lists no items when there is no catalog page', () => {
    expect(sitemapEntries({ origin: 'https://a.example', pages: ['/'], catalog: null, items: [item('x')] }).map((e) => e.url)).toEqual(['https://a.example/'])
  })
})

describe('sitemapXml', () => {
  it('writes a valid urlset and escapes URLs', () => {
    const xml = sitemapXml([{ url: 'https://a.example/?a=1&b=2', priority: 1 }])
    expect(xml).toContain('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">')
    expect(xml).toContain('<loc>https://a.example/?a=1&amp;b=2</loc>')
    expect(xml).toContain('<priority>1.0</priority>')
    expect(xml).not.toContain('<lastmod>')
  })
})

describe('robotsTxt', () => {
  it('points at the sitemap, or blocks everything for a site that must not be indexed', () => {
    expect(robotsTxt('https://a.example/')).toContain('Sitemap: https://a.example/sitemap.xml')
    expect(robotsTxt('https://a.example', { indexable: false })).toBe('User-Agent: *\nDisallow: /\n')
  })
})
