import { describe, expect, it } from 'vitest'
import { messages } from '@/lib/i18n/messages'
import { renderEmail } from '@/lib/email/render'
import { customerPlacedEmail, depositPaidEmail, ownerDepositPaidEmail, ownerDisputeEmail, ownerNewBookingEmail, refundEmail, statusEmail, type BookingEmailFacts } from './emails'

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
  deposit: { cents: 0, collection: 'none', methods: [], payUrl: null },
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
      deposit: { cents: 2000, collection: 'manual', methods: [{ method: 'zelle', handle: 'pay@testnails.com', instructions: 'Add your booking code' }, { method: 'cash', handle: '', instructions: '' }], payUrl: null },
    })
    expect(email.subject).toContain('Request received')
    const t = text(email)
    expect(t).toContain('Please send the $20 deposit')
    expect(t).toContain('Zelle: pay@testnails.com. Add your booking code')
    expect(t).toMatch(/\nCash\n/)
  })

  it('offers card next to a manual method in the placed email, but not to the owner', () => {
    const payUrl = 'https://test-nails.example.com/booking/tok/pay'
    const f = { ...facts, status: 'pending' as const, deposit: { cents: 2000, collection: 'manual' as const, methods: [{ method: 'zelle' as const, handle: 'pay@testnails.com', instructions: '' }], payUrl } }
    const email = customerPlacedEmail(messages.en, 'en', f)
    expect(email.content.paragraphs).toContain('Or pay it by card online.')
    expect(email.content.cta).toEqual({ label: 'Pay deposit · $20', url: payUrl })
    const owner = ownerNewBookingEmail(messages.en, 'en', f, 'https://app.example.com')
    expect(text(owner)).not.toContain(payUrl)
  })

  it('writes the owner email with contact, notes and answers; pending asks for an answer', () => {
    const email = ownerNewBookingEmail(messages.en, 'en', { ...facts, status: 'pending', notes: 'Short nails please', answers: [{ label: 'Inspiration', value: 'beach' }, { label: 'Photos', value: '', files: 2 }], deposit: { cents: 2000, collection: 'later', methods: [], payUrl: null } }, 'https://app.example.com/test-nails/bookings')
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
      deposit: { cents: 1050, collection: 'later', methods: [], payUrl: null },
      order: { lines: [{ name: 'Cupcakes', quantity: 6, options: ['Vanilla'] }, { name: 'Custom cake', quantity: 1, options: [] }], endsAt: '2027-03-13T20:00:00.000Z' },
      manageUrl: 'https://test-bakery.example.com/booking/tok',
    }
    const zelle = { cents: 4500, collection: 'manual' as const, methods: [{ method: 'zelle' as const, handle: 'pay@bakery.com', instructions: 'Add your order code' }], payUrl: null }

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

    it('confirms an estimate whose deposit can be paid by card: the email asks for it with a Pay button', () => {
      const payUrl = 'https://test-bakery.example.com/booking/tok/pay'
      const confirmed = { ...order, status: 'confirmed' as const, totalCents: 9500, isEstimate: false, order: { ...order.order!, finalPrice: { note: null } } }
      // Card only (no manual methods): pay by card instead of "the business will contact you"
      const cardOnly = statusEmail(messages.en, 'en', { ...confirmed, deposit: { cents: 4750, collection: 'later', methods: [], payUrl } }, 'confirmed')
      const t = text(cardOnly)
      expect(t).toContain('Pay the $47.50 deposit by card online.')
      expect(t).not.toContain('will contact you')
      expect(cardOnly.content.cta).toEqual({ label: 'Pay deposit · $47.50', url: payUrl })
      expect(t).toMatchSnapshot()
      // Manual methods and card: both are offered
      const both = statusEmail(messages.en, 'en', { ...confirmed, deposit: { ...zelle, payUrl } }, 'confirmed')
      expect(both.content.paragraphs).toContain('Or pay it by card online.')
      expect(both.content.cta?.url).toBe(payUrl)
      // A ready email doesn't ask for the deposit: its button stays the order's page
      expect(statusEmail(messages.en, 'en', { ...confirmed, status: 'ready', deposit: { ...zelle, payUrl } }, 'ready').content.cta?.url).toBe(order.manageUrl)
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

describe('payment emails', () => {
  const paid = { ...facts, deposit: { cents: 2000, collection: 'card' as const, methods: [], payUrl: null } }
  const order = { ...facts, order: { lines: [{ name: 'Cupcakes', quantity: 12, options: [] }], endsAt: '2027-03-14T19:00:00.000Z' } }

  it('says a held booking\'s deposit was paid by card in the placed emails', () => {
    expect(text(customerPlacedEmail(messages.en, 'en', paid))).toContain('Your $20 deposit was paid by card.')
    expect(text(ownerNewBookingEmail(messages.en, 'en', paid, 'https://app.example.com'))).toContain('They paid the $20 deposit by card.')
  })

  it('tells both sides when a deposit is paid later', () => {
    const customer = depositPaidEmail(messages.en, 'en', facts, 2000)
    expect(customer.subject).toBe('Test Nails received your deposit')
    expect(customer.content.paragraphs[0]).toBe('Test Nails received your $20 deposit for your booking, paid by card.')
    expect(customer.content.cta?.url).toBe(facts.manageUrl)
    const owner = ownerDepositPaidEmail(messages.en, 'en', order, 2000, 'https://app.example.com/test-nails/orders')
    expect(owner.content.paragraphs[0]).toBe('Ana paid the $20 deposit for order K7P2QX by card.')
    expect(owner.content.cta?.url).toBe('https://app.example.com/test-nails/orders')
  })

  it('confirms a refund, with how long it takes', () => {
    const email = refundEmail(messages.en, 'en', facts, 500)
    expect(email.subject).toBe('Test Nails refunded $5')
    expect(email.content.paragraphs).toEqual(['Test Nails refunded $5 of your deposit for your booking to the card you paid with.', 'It can take several business days to show on your statement.'])
    expect(text(email)).toMatchSnapshot()
  })

  it('explains money that came back because it could not be applied', () => {
    const lost = refundEmail(messages.en, 'en', facts, 2000, { returned: 'hold_lost', bookUrl: 'https://test-nails.example.com/book' })
    expect(lost.subject).toBe('Your payment to Test Nails was refunded')
    expect(lost.content.paragraphs[0]).toBe('Your $20 payment arrived after your booking was no longer held for you, so it was refunded in full to your card.')
    expect(lost.content.cta).toEqual({ label: 'Book again', url: 'https://test-nails.example.com/book' })
    expect(refundEmail(messages.en, 'en', facts, 2000, { returned: 'booking_canceled' }).content.paragraphs[0]).toContain('no longer held')
    const twice = refundEmail(messages.en, 'en', facts, 2000, { returned: 'already_paid', bookUrl: 'https://test-nails.example.com/book' })
    expect(twice.content.paragraphs[0]).toBe('The deposit for your booking was paid twice, so the extra $20 payment was refunded in full to your card.')
    expect(twice.content.cta?.url).toBe(facts.manageUrl)
    expect(refundEmail(messages.es, 'es', order, 2000, { returned: 'hold_lost' }).content.paragraphs[0]).toBe('Tu pago de $20 llegó cuando ya no se guardaba tu lugar para tu pedido, así que se te reembolsó completo a tu tarjeta.')
  })

  it('tells the owner about a dispute and when to answer by', () => {
    const email = ownerDisputeEmail(messages.en, 'en', facts, 2000, '2027-03-20T23:59:59.000Z', 'https://app.example.com/test-nails/payments/history?filter=disputes')
    expect(email.subject).toBe('A customer disputed a $20 payment')
    expect(email.content.paragraphs).toEqual(['Ana disputed the $20 deposit for booking K7P2QX with their bank.', expect.stringMatching(/^Respond from your Stripe dashboard by Sat, Mar 20, 4:59 PM\. /)])
    expect(ownerDisputeEmail(messages.en, 'en', facts, 2000, null, 'https://x').content.paragraphs[1]).toContain('as soon as you can')
  })
})
