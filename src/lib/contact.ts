import 'server-only'
import { PLATFORM, marketingUrl } from '@/lib/brand'
import { renderEmail } from '@/lib/email/render'
import { sendEmail } from '@/lib/email/send'
import { getPlatformSettings } from '@/lib/platform/settings'
import type { ContactInquiry } from './contact-form'

export { contactInquiry, type ContactInquiry } from './contact-form'

/**
 * The marketing site's contact form: one inquiry, emailed to the inbox the operator set in /ops
 * (platform_settings.contact_inbox), with the visitor as the reply-to. Sent at once rather than
 * through the outbox, because the visitor waits on screen and is told if it failed, so they can
 * send again; every value is escaped by the email layout.
 */

export async function sendContactInquiry(inquiry: ContactInquiry): Promise<{ sent: boolean }> {
  const { contactInbox } = await getPlatformSettings()
  const heading = `${inquiry.business} wants a website`
  const { html, text } = renderEmail(
    { name: PLATFORM.name },
    {
      heading,
      paragraphs: inquiry.message ? [inquiry.message] : [],
      details: [
        { label: 'Name', value: inquiry.name },
        { label: 'Email', value: inquiry.email },
        { label: 'Business', value: inquiry.business },
        ...(inquiry.phone ? [{ label: 'Phone', value: inquiry.phone }] : []),
      ],
      footer: `Sent from the contact form at ${marketingUrl('/').replace(/^https?:\/\//, '').replace(/\/$/, '')}. Reply to answer ${inquiry.name} directly.`,
      lang: 'en',
    },
  )
  const { sent } = await sendEmail({ to: contactInbox, subject: `${heading} — new ${PLATFORM.name} inquiry`, html, text, replyTo: inquiry.email })
  return { sent }
}
