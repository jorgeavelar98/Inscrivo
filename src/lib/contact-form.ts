/**
 * The marketing contact form's fields, shared by the form (src/components/marketing/Contact.tsx,
 * its maxLength) and the route (src/lib/contact.ts), so the form never lets a visitor send what
 * the server refuses. The email rule is the browser's own (type="email" accepts "a@b"): the
 * address is only the reply-to, and a lead is worth more than a strict check.
 */
import { z } from 'zod'

export const CONTACT_LIMITS = { name: 120, email: 254, business: 160, phone: 40, message: 5000 } as const

const optional = (max: number) => z.string().trim().max(max).optional().transform((v) => v || null)

export const contactInquiry = z.object({
  name: z.string().trim().min(1).max(CONTACT_LIMITS.name),
  email: z.string().trim().max(CONTACT_LIMITS.email).regex(/^[^@\s]+@[^@\s]+$/),
  business: z.string().trim().min(1).max(CONTACT_LIMITS.business),
  phone: optional(CONTACT_LIMITS.phone),
  message: optional(CONTACT_LIMITS.message),
})
export type ContactInquiry = z.infer<typeof contactInquiry>
