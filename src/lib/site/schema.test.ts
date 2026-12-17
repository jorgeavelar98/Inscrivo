import { describe, expect, it } from 'vitest'
import { parseSite, siteSchema, withProtocol } from './schema'

describe('site links', () => {
  const bad = ['javascript:alert(1)//x', 'JavaScript:alert(1)', 'data:text/html,<script>alert(1)</script>', 'vbscript:x']

  it('refuses links that are not http(s) for the main button, social and order links', () => {
    for (const href of bad) {
      expect(siteSchema.safeParse({ cta: { kind: 'link', url: href } }).success, href).toBe(false)
      expect(siteSchema.safeParse({ social: { instagram: href } }).success, href).toBe(false)
      expect(siteSchema.safeParse({ orderLinks: { doordash: href } }).success, href).toBe(false)
    }
    expect(siteSchema.parse({ cta: { kind: 'link', url: 'https://example.com/gift-cards' } }).cta?.url).toBe('https://example.com/gift-cards')
  })

  it('drops a stored bad link on read instead of rendering it', () => {
    const site = parseSite({ hero: { headline: 'Hi' }, cta: { kind: 'link', url: 'javascript:alert(1)' } })
    expect(site.cta).toBeNull()
    expect(site.hero.headline).toBe('Hi')
  })
})

describe('web addresses people type', () => {
  it('adds https:// to a bare host and leaves a scheme alone', () => {
    expect(withProtocol('www.joesnails.com')).toBe('https://www.joesnails.com')
    expect(withProtocol(' joesnails.com/menu ')).toBe('https://joesnails.com/menu')
    expect(withProtocol('http://joesnails.com')).toBe('http://joesnails.com')
    expect(withProtocol('javascript:alert(1)')).toBe('javascript:alert(1)')
    expect(withProtocol('not a link')).toBe('not a link')
  })

  it('saves a bare host as https and still refuses junk and other schemes', () => {
    expect(siteSchema.parse({ social: { website: 'www.foo.com' } }).social.website).toBe('https://www.foo.com')
    expect(siteSchema.safeParse({ social: { website: 'not a link' } }).success).toBe(false)
    expect(siteSchema.safeParse({ social: { website: 'javascript:alert(1)' } }).success).toBe(false)
  })
})
