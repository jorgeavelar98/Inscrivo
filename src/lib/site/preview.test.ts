import { describe, expect, it } from 'vitest'
import type { Business } from '@/lib/businesses/model'
import { parseSite } from './schema'
import { applySiteDraft, previewLinkAction, previewPage } from './preview'

const business = {
  name: 'Saved',
  contact: { phone: '555', email: null },
  site: parseSite({ tagline: 'Saved tagline', reviews: [{ author: 'Ana', text: 'Great', rating: 5 }] }),
} as unknown as Business

describe('applySiteDraft', () => {
  it('keeps the saved business without a draft', () => {
    expect(applySiteDraft(business, null)).toBe(business)
  })

  it('lays the draft over the saved fields and keeps the site keys it leaves out', () => {
    const next = applySiteDraft(business, { name: 'Draft', site: { tagline: null } })
    expect(next.name).toBe('Draft')
    expect(next.contact).toEqual(business.contact)
    expect(next.site.tagline).toBeNull()
    expect(next.site.reviews).toEqual(business.site.reviews)
  })
})

describe('previewPage', () => {
  it('reads the site pages', () => {
    expect(previewPage('/')).toEqual({ page: 'home' })
    expect(previewPage('/about')).toEqual({ page: 'about' })
    expect(previewPage('/gallery')).toEqual({ page: 'gallery' })
    expect(previewPage('/contact')).toEqual({ page: 'contact' })
  })

  it('opens the catalog under either name, and its items', () => {
    expect(previewPage('/services')).toEqual({ page: 'catalog' })
    expect(previewPage('/menu')).toEqual({ page: 'catalog' })
    expect(previewPage('/menu/chocolate%20cake')).toEqual({ page: 'item', slug: 'chocolate cake' })
  })

  it('keeps the item picked for booking', () => {
    expect(previewPage('/book?item=gel')).toEqual({ page: 'book', item: 'gel' })
    expect(previewPage('/book')).toEqual({ page: 'book', item: null })
    expect(previewPage('/book/gel')).toEqual({ page: 'book', item: 'gel' })
  })

  it('ignores the hash and reports unknown paths', () => {
    expect(previewPage('/about#team')).toEqual({ page: 'about' })
    expect(previewPage('/pricing')).toEqual({ page: 'notFound' })
    expect(previewPage('/about/more')).toEqual({ page: 'notFound' })
    expect(previewPage('/services/a/b')).toEqual({ page: 'notFound' })
  })
})

describe('previewLinkAction', () => {
  it('sorts links into what the preview does with them', () => {
    expect(previewLinkAction('/contact')).toBe('page')
    expect(previewLinkAction('#cat-1')).toBe('scroll')
    expect(previewLinkAction('https://instagram.com/x')).toBe('web')
    expect(previewLinkAction('//evil.example')).toBe('none')
    expect(previewLinkAction('tel:555')).toBe('none')
    expect(previewLinkAction('mailto:a@b.c')).toBe('none')
  })
})
