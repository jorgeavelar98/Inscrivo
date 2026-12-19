import { contactInquiry, sendContactInquiry } from '@/lib/contact'

/** The marketing site's contact form (src/components/marketing/Contact.tsx): validated, then emailed to the operator's inbox. */
export async function POST(request: Request) {
  const body: unknown = await request.json().catch(() => null)
  const parsed = contactInquiry.safeParse(body)
  if (!parsed.success) return Response.json({ error: 'Missing required fields' }, { status: 400 })
  const { sent } = await sendContactInquiry(parsed.data)
  if (!sent) return Response.json({ error: 'Failed to send email' }, { status: 500 })
  return Response.json({ success: true })
}
