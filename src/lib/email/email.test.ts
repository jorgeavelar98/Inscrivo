import { describe, expect, it } from 'vitest'
import { PLATFORM } from '@/lib/brand'
import { addressOf, cleanDisplayName, emailSender } from './address'
import { escapeHtml, renderEmail } from './render'

describe('emailSender', () => {
  it('sends as "<business> via <platform>" from the platform address', () => {
    expect(emailSender('Simply Cheesekake', 'Platform <bookings@example.com>')).toBe(`"Simply Cheesekake via ${PLATFORM.name}" <bookings@example.com>`)
  })
  it('falls back to the platform sender without a business', () => {
    expect(emailSender(null, 'Platform <bookings@example.com>')).toBe('Platform <bookings@example.com>')
    expect(emailSender('  ', 'x@example.com')).toBe('x@example.com')
  })
  it('strips header-breaking characters from names', () => {
    expect(cleanDisplayName('Evil"\r\nBcc: <a@b.c>')).toBe('Evil Bcc: a@b.c')
    expect(addressOf('a@b.c')).toBe('a@b.c')
  })
})

describe('renderEmail', () => {
  const brand = { name: 'Tom & Jerry <Café>', color: '#fde68a', logoUrl: null }
  const content = {
    heading: 'Join <b>us</b>',
    paragraphs: ['Hi "there"'],
    cta: { label: 'Accept', url: 'https://app.example.com/invite/abc' },
    note: 'Expires soon',
    footer: 'Sent by the platform',
  }

  it('escapes every user value', () => {
    const { html } = renderEmail(brand, content)
    expect(html).toContain('Tom &amp; Jerry &lt;Café&gt;')
    expect(html).toContain('Join &lt;b&gt;us&lt;/b&gt;')
    expect(html).toContain('Hi &quot;there&quot;')
    expect(html).not.toContain('<b>us</b>')
  })

  it('uses a readable text color on light brand colors', () => {
    const { html } = renderEmail(brand, content)
    expect(html).toContain('color:#111111;text-decoration:none')
  })

  it('drops non-http links and invalid colors', () => {
    const { html, text } = renderEmail({ name: 'X', color: 'red', logoUrl: 'javascript:alert(1)' }, { ...content, cta: { label: 'Go', url: 'javascript:alert(1)' } })
    expect(html).not.toContain('javascript:')
    expect(html).toContain('#111111')
    expect(text).not.toContain('Go:')
  })

  it('produces a plain-text alternative with the link', () => {
    const { text } = renderEmail(brand, content)
    expect(text).toContain('Accept: https://app.example.com/invite/abc')
    expect(text.startsWith('Join <b>us</b>')).toBe(true)
  })

  it('escapes all five HTML-special characters', () => {
    expect(escapeHtml(`<a href="x">'&'</a>`)).toBe('&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;')
  })
})
