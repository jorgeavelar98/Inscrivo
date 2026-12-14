import { describe, expect, it } from 'vitest'
import { messages } from '@/lib/i18n/messages'
import { renderEmail } from '@/lib/email/render'
import { customerPlacedEmail, ownerNewBookingEmail, statusEmail, type BookingEmailFacts } from './emails'

const facts: BookingEmailFacts = {
  platformName: 'Inscrivo',
  business: { name: 'Test Nails', phone: '(555) 010-2030', timezone: 'America/Los_Angeles' },
  customer: { name: 'Ana', email: 'ana@example.com', phone: null },
  reference: 'K7P2QX',
  status: 'confirmed',
  startsAt: '2027-03-14T17:00:00.000Z',
  serviceName: 'Gel manicure',
  options: ['Long', 'Chrome'],
  staffName: 'Tina',
  totalCents: 6500,
  isEstimate: false,
  deposit: { cents: 0, collection: 'none', methods: [] },
  notes: null,
  answers: [],
  manageUrl: 'https://test-nails.example.com/booking/tok',
}
const brand = { name: 'Test Nails', color: '#db2777' }
const text = (e: { content: Parameters<typeof renderEmail>[1] }) => renderEmail(brand, e.content).text

describe('booking emails', () => {
  it('confirms to the customer with the details and a manage link', () => {
    const email = customerPlacedEmail(messages.en, 'en', facts)
    expect(email.subject).toBe('You’re booked with Test Nails: Sun, Mar 14, 10:00 AM')
    expect(text(email)).toMatchSnapshot()
  })

  it('tells the customer a request is waiting, with manual deposit instructions', () => {
    const email = customerPlacedEmail(messages.en, 'en', {
      ...facts,
      status: 'pending',
      deposit: { cents: 2000, collection: 'manual', methods: [{ method: 'zelle', handle: 'pay@testnails.com', instructions: 'Add your booking code' }, { method: 'cash', handle: '', instructions: '' }] },
    })
    expect(email.subject).toContain('Request received')
    const t = text(email)
    expect(t).toContain('Please send the $20 deposit')
    expect(t).toContain('Zelle: pay@testnails.com. Add your booking code')
    expect(t).toMatch(/\nCash\n/)
  })

  it('writes the owner email with contact, notes and answers; pending asks for an answer', () => {
    const email = ownerNewBookingEmail(messages.en, 'en', { ...facts, status: 'pending', notes: 'Short nails please', answers: [{ label: 'Inspiration', value: 'beach' }], deposit: { cents: 2000, collection: 'later', methods: [] } }, 'https://app.example.com/test-nails/bookings')
    expect(email.subject).toBe('Booking request: Ana, Sun, Mar 14, 10:00 AM')
    expect(email.content.heading).toBe('New request: needs your answer')
    expect(text(email)).toMatchSnapshot()
  })

  it('writes status emails in Spanish, with the business’s message', () => {
    const declined = statusEmail(messages.es, 'es', facts, 'declined', { message: 'Estamos llenos', bookUrl: 'https://test-nails.example.com/book' })
    expect(declined.subject.startsWith('No disponible: Test Nails')).toBe(true)
    expect(declined.content.paragraphs).toContain('Mensaje de Test Nails: Estamos llenos')
    expect(declined.content.cta?.label).toBe('Reservar de nuevo')
    expect(statusEmail(messages.en, 'en', facts, 'canceled').content.cta).toBeUndefined()
    expect(statusEmail(messages.en, 'en', facts, 'confirmed').content.cta?.url).toBe(facts.manageUrl)
  })

  it('escapes customer text in the HTML', () => {
    const email = ownerNewBookingEmail(messages.en, 'en', { ...facts, customer: { ...facts.customer, name: '<b>x</b>' } }, 'https://app.example.com')
    expect(renderEmail(brand, email.content).html).not.toContain('<b>x</b>')
  })
})
