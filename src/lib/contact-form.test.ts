import { describe, expect, it } from 'vitest'
import { CONTACT_LIMITS, contactInquiry } from './contact-form'

describe('the contact form’s rules', () => {
  const ok = { name: 'Ana', email: 'ana@example.com', business: 'Ana’s Nails' }
  it('accepts everything the form lets a visitor send', () => {
    expect(contactInquiry.safeParse({ ...ok, message: 'x'.repeat(CONTACT_LIMITS.message), phone: '' }).success).toBe(true)
    // The browser's type="email" accepts an address without a dot in the domain
    expect(contactInquiry.parse({ ...ok, email: ' ana@localhost ' }).email).toBe('ana@localhost')
    expect(contactInquiry.parse({ ...ok, phone: ' ', message: '' })).toMatchObject({ phone: null, message: null })
  })
  it('refuses what the form can’t send: missing fields, no address, past a limit', () => {
    expect(contactInquiry.safeParse({ ...ok, name: ' ' }).success).toBe(false)
    expect(contactInquiry.safeParse({ ...ok, email: 'ana' }).success).toBe(false)
    expect(contactInquiry.safeParse({ ...ok, business: 'x'.repeat(CONTACT_LIMITS.business + 1) }).success).toBe(false)
  })
})
