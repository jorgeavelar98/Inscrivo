/**
 * Sender addresses. Every email goes out from the platform's verified address (PLATFORM.email.from);
 * mail sent on a business's behalf shows its name: "Simply Cheesekake via Inscrivo".
 */
import { PLATFORM } from '@/lib/brand'

/** The bare address inside a "Name <address>" header value (or the value itself). */
export function addressOf(from: string): string {
  return from.match(/<([^>]+)>/)?.[1]?.trim() ?? from.trim()
}

/** A header-safe display name: no quotes, angle brackets or line breaks, at most 80 characters. */
export function cleanDisplayName(name: string): string {
  return name.replace(/[\r\n"<>\\]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80)
}

/** From header for mail about `businessName`; the platform's own sender when there's none. */
export function emailSender(businessName?: string | null, from: string = PLATFORM.email.from): string {
  const name = businessName ? cleanDisplayName(businessName) : ''
  if (!name) return from
  return `"${name} via ${PLATFORM.name}" <${addressOf(from)}>`
}
