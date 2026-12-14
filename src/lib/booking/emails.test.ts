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
    const email = ownerNewBookingEmail(messages.en, 'en', { ...facts, status: 'pending', notes: 'Short nails please', answers: [{ label: 'Inspiration', value: 'beach' }, { label: 'Photos', value: '', files: 2 }], deposit: { cents: 2000, collection: 'later', methods: [] } }, 'https://app.example.com/test-nails/bookings')
    expect(email.subject).toBe('Booking request: Ana, Sun, Mar 14, 10:00 AM')
    expect(email.content.heading).toBe('New request: needs your answer')
    expect(text(email)).toContain('Photos: 2 files attached (open them from your dashboard)')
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

  describe('pickup orders', () => {
    const order: BookingEmailFacts = {
      ...facts,
      business: { name: 'Test Bakery', phone: null, timezone: 'America/Los_Angeles' },
      status: 'pending',
      startsAt: '2027-03-13T18:00:00.000Z',
      serviceName: 'Cupcakes, Custom cake',
      options: [],
      staffName: null,
      totalCents: 2100,
      isEstimate: true,
      deposit: { cents: 1050, collection: 'later', methods: [] },
      order: { lines: [{ name: 'Cupcakes', quantity: 6, options: ['Vanilla'] }, { name: 'Custom cake', quantity: 1, options: [] }], endsAt: '2027-03-13T20:00:00.000Z' },
      manageUrl: 'https://test-bakery.example.com/booking/tok',
    }
    const zelle = { cents: 4500, collection: 'manual' as const, methods: [{ method: 'zelle' as const, handle: 'pay@bakery.com', instructions: 'Add your order code' }] }

    it('tells the customer an estimate waits for its price, with the items and pickup window, and no deposit yet', () => {
      const email = customerPlacedEmail(messages.en, 'en', order)
      expect(email.subject).toBe('Order received by Test Bakery: pickup Sat, Mar 13, 10:00 AM')
      const t = text(email)
      expect(t).toContain('6 × Cupcakes (Vanilla)\n1 × Custom cake')
      expect(t).toContain('Pickup: Sat, Mar 13, 10:00 AM – 12:00 PM')
      expect(t).toContain('confirm it with the final price')
      expect(t).not.toContain('Deposit:')
      expect(t).not.toContain('Please send')
      expect(t).toMatchSnapshot()
      expect(renderEmail(brand, email.content).html).toContain('6 × Cupcakes (Vanilla)<br>1 × Custom cake')
    })

    it('confirms with the final price, its reason and the deposit instructions', () => {
      const email = statusEmail(messages.en, 'en', { ...order, status: 'confirmed', totalCents: 9000, isEstimate: false, deposit: zelle, order: { ...order.order!, finalPrice: { note: '3 tiers' } } }, 'confirmed')
      expect(email.subject).toBe('Order confirmed: Test Bakery, pickup Sat, Mar 13, 10:00 AM')
      const t = text(email)
      expect(t).toContain('Final price: $90 (3 tiers).')
      expect(t).toContain('Please send the $45 deposit with one of these:')
      expect(t).not.toContain('confirmed once it arrives')
      expect(email.content.cta?.label).toBe('View your order')
      expect(t).toMatchSnapshot()
    })

    it('says when the order is ready, and when its price changed', () => {
      const ready = statusEmail(messages.en, 'en', { ...order, status: 'ready', isEstimate: false }, 'ready')
      expect(ready.subject).toBe('Ready for pickup: Test Bakery')
      expect(ready.content.paragraphs[0]).toBe('Hi Ana, your order from Test Bakery is ready. Pick it up Sat, Mar 13, 10:00 AM – 12:00 PM.')
      const updated = statusEmail(messages.es, 'es', { ...order, status: 'confirmed', totalCents: 8000, isEstimate: false, order: { ...order.order!, finalPrice: { note: null } } }, 'updated')
      expect(updated.content.heading).toBe('Cambió el precio de tu pedido')
      expect(updated.content.paragraphs[1]).toMatch(/^Precio final: .*80.*\.$/)
    })

    it('tells the owner what was ordered and that the price is theirs to set', () => {
      const email = ownerNewBookingEmail(messages.en, 'en', order, 'https://app.example.com/test-bakery/orders')
      expect(email.subject).toBe('Order request: Ana, pickup Sat, Mar 13, 10:00 AM')
      const t = text(email)
      expect(t).toContain('Ana (ana@example.com) ordered 6 × Cupcakes (Vanilla), 1 × Custom cake.')
      expect(t).toContain('Set the final price when you confirm.')
      expect(t).not.toContain('no payment method is turned on')
      expect(email.content.cta?.label).toBe('Open orders')
    })

    it('an order with only price-on-request items says so instead of $0', () => {
      const t = text(customerPlacedEmail(messages.en, 'en', { ...order, totalCents: 0 }))
      expect(t).toContain('Estimated total: Price on request')
      expect(t).not.toContain('$0')
    })

    it('a declined order invites ordering again', () => {
      const declined = statusEmail(messages.en, 'en', { ...order, status: 'declined' }, 'declined', { bookUrl: 'https://test-bakery.example.com/order' })
      expect(declined.subject).toBe('Order not available: Test Bakery')
      expect(declined.content.cta).toEqual({ label: 'Order again', url: 'https://test-bakery.example.com/order' })
    })
  })
})
