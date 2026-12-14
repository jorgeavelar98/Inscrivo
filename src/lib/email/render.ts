/**
 * One email layout for everything the platform sends (invites now; booking confirmations and
 * reminders later). Pure: content in, { html, text } out. The header carries the business's own
 * name, logo and color, so mail reads as coming from the business; the footer line can credit
 * the platform. Every value is escaped, since names and messages come from users.
 */
import { readableOn } from '@/lib/branding/css'

export interface EmailBrand {
  name: string
  logoUrl?: string | null
  /** #rrggbb; falls back to near-black */
  color?: string | null
}

export interface EmailContent {
  /** Hidden preview line shown by inboxes after the subject */
  preheader?: string
  heading: string
  paragraphs: string[]
  /** A one-time code shown large, e.g. a 6-digit verification code */
  code?: string
  /** Label/value rows, e.g. a booking's service, date and price */
  /** Label/value rows; a value's line breaks are kept */
  details?: { label: string; value: string }[]
  cta?: { label: string; url: string }
  /** Small print under the button, e.g. "This link expires in 7 days." */
  note?: string
  /** Last line, e.g. "Sent by Inscrivo on behalf of …" */
  footer?: string
  /** The html lang attribute */
  lang?: string
}

export function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')
}

const HEX = /^#[0-9a-fA-F]{6}$/

function safeUrl(url: string): string | null {
  return /^https?:\/\//i.test(url) ? url : null
}

export function renderEmail(brand: EmailBrand, content: EmailContent): { html: string; text: string } {
  const color = brand.color && HEX.test(brand.color) ? brand.color : '#111111'
  const onColor = readableOn(color)
  const logo = brand.logoUrl ? safeUrl(brand.logoUrl) : null
  const cta = content.cta && safeUrl(content.cta.url) ? content.cta : null
  const e = escapeHtml

  const header = logo
    ? `<img src="${e(logo)}" alt="${e(brand.name)}" height="48" style="display:block;margin:0 auto;max-height:48px;max-width:220px;border:0;">`
    : `<p style="margin:0;font-size:20px;font-weight:700;color:${onColor};">${e(brand.name)}</p>`
  const headerBg = logo ? '#ffffff' : color

  const html = `<!DOCTYPE html>
<html lang="${e(content.lang ?? 'en')}">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${e(content.heading)}</title></head>
<body style="margin:0;padding:0;background:#f4f4f5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;color:#18181b;">
${content.preheader ? `<div style="display:none;max-height:0;overflow:hidden;">${e(content.preheader)}</div>` : ''}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:32px 16px;">
<tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #e4e4e7;">
<tr><td style="background:${headerBg};padding:24px;text-align:center;border-bottom:4px solid ${color};">${header}</td></tr>
<tr><td style="padding:32px 32px 8px;">
<h1 style="margin:0 0 16px;font-size:22px;line-height:1.3;">${e(content.heading)}</h1>
${content.paragraphs.map((p) => `<p style="margin:0 0 14px;font-size:15px;line-height:1.6;color:#3f3f46;">${e(p)}</p>`).join('\n')}
</td></tr>
${content.code ? `<tr><td style="padding:4px 32px 16px;"><p style="margin:0;font-family:ui-monospace,Menlo,Consolas,monospace;font-size:32px;font-weight:700;letter-spacing:8px;color:#18181b;background:#f4f4f5;border-radius:12px;padding:16px;text-align:center;">${e(content.code)}</p></td></tr>` : ''}
${content.details?.length ? `<tr><td style="padding:4px 32px 16px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #e4e4e7;border-radius:12px;">${content.details.map((d, i) => `<tr><td style="padding:10px 14px;font-size:13px;color:#71717a;${i ? 'border-top:1px solid #e4e4e7;' : ''}">${e(d.label)}</td><td style="padding:10px 14px;font-size:14px;font-weight:600;text-align:right;${i ? 'border-top:1px solid #e4e4e7;' : ''}">${e(d.value).replace(/\n/g, '<br>')}</td></tr>`).join('')}</table></td></tr>` : ''}
${cta ? `<tr><td style="padding:8px 32px 8px;"><a href="${e(cta.url)}" style="display:inline-block;background:${color};color:${onColor};text-decoration:none;font-weight:600;font-size:15px;padding:12px 22px;border-radius:10px;">${e(cta.label)}</a></td></tr>` : ''}
${content.note ? `<tr><td style="padding:8px 32px 0;"><p style="margin:0;font-size:13px;color:#71717a;">${e(content.note)}</p></td></tr>` : ''}
<tr><td style="padding:24px 32px 28px;"><p style="margin:0;font-size:12px;color:#a1a1aa;">${e(content.footer ?? '')}</p></td></tr>
</table>
</td></tr>
</table>
</body>
</html>`

  const text = [
    content.heading,
    '',
    ...content.paragraphs.flatMap((p) => [p, '']),
    ...(content.code ? [content.code, ''] : []),
    ...(content.details?.length ? [...content.details.map((d) => `${d.label}: ${d.value}`), ''] : []),
    ...(cta ? [`${cta.label}: ${cta.url}`, ''] : []),
    ...(content.note ? [content.note, ''] : []),
    ...(content.footer ? [content.footer] : []),
  ]
    .join('\n')
    .trim()

  return { html, text }
}
