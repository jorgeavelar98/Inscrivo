/**
 * Parsers for the free-text values in the legacy InscrivoSites and Preordy data: price strings,
 * wall-clock times, US addresses and phone numbers. Pure and forgiving: anything they can't read
 * comes back as null (or a "quote" price) instead of throwing, so one odd value never stops the
 * migration. Used by scripts/migrate-legacy.ts through ./plan.ts.
 */
import { createHash } from 'node:crypto'
import type { PriceType } from '@/lib/catalog/schema'
import type { Address } from '@/lib/site/schema'

export interface ParsedPrice {
  priceType: PriceType
  priceCents: number | null
  /** The original text when it says more than the number ("$24 / dozen", "$45 – $60"), else null */
  note: string | null
}

const AMOUNT = /\$\s*(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?|(?<![\w.])(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?(?![\w%])/g
const FROM_WORDS = /\b(from|starting(?:\s+at)?|starts\s+at|desde|a\s+partir\s+de)\b/i
const FREE_WORDS = /\b(free|gratis|complimentary)\b/i

function toCents(whole: string, fraction: string | undefined): number {
  return Number(whole.replace(/,/g, '')) * 100 + (fraction ? Number(fraction.padEnd(2, '0')) : 0)
}

/**
 * "$7.50" -> fixed 750 · "From $50" / "$50+" -> starting_at 5000 · "$45 – $60" -> starting_at
 * 4500 (with the range kept as a note) · "$24 / dozen" -> fixed 2400 (note) · "Free" -> free 0 ·
 * "Custom quote", "", null or anything without a number -> quote.
 */
export function parseLegacyPrice(text: string | null | undefined): ParsedPrice {
  const raw = (text ?? '').trim()
  if (!raw) return { priceType: 'quote', priceCents: null, note: null }

  const amounts = [...raw.matchAll(AMOUNT)].map((m) => (m[1] !== undefined ? toCents(m[1], m[2]) : toCents(m[3], m[4])))
  if (!amounts.length) {
    if (FREE_WORDS.test(raw)) return { priceType: 'free', priceCents: 0, note: null }
    return { priceType: 'quote', priceCents: null, note: null }
  }

  const isRange = amounts.length > 1
  const isFrom = FROM_WORDS.test(raw) || /\d\s*\+/.test(raw) || isRange
  // Whatever is left after removing amounts and the "from" words carries meaning (a unit, a range)
  const leftover = raw.replace(AMOUNT, '').replace(FROM_WORDS, '').replace(/[\s+$.,:]/g, '')
  const note = isRange || /[\p{L}\d/]/u.test(leftover) ? raw : null
  const cents = Math.min(...amounts)
  if (cents === 0 && !isFrom) return { priceType: 'free', priceCents: 0, note }
  return { priceType: isFrom ? 'starting_at' : 'fixed', priceCents: cents, note }
}

/** Dollars (Preordy stored floats like 7.5) to integer cents. */
export function dollarsToCents(value: unknown): number | null {
  const n = typeof value === 'string' ? Number(value) : value
  return typeof n === 'number' && Number.isFinite(n) ? Math.round(n * 100) : null
}

/** "7:00 AM" / "7am" / "19:30" / "0900" (Google periods) -> "07:00"; null when unreadable or "Closed". */
export function parseWallTime(text: string | null | undefined): string | null {
  const raw = (text ?? '').trim().toLowerCase().replace(/\./g, '')
  const compact = raw.match(/^(\d{2})(\d{2})$/)
  const m = compact ? [raw, compact[1], compact[2], undefined] : raw.match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/)
  if (!m) return null
  let h = Number(m[1])
  const min = m[2] ? Number(m[2]) : 0
  const suffix = m[3]
  if (suffix) {
    if (h < 1 || h > 12) return null
    if (suffix === 'am') h = h === 12 ? 0 : h
    else h = h === 12 ? 12 : h + 12
  }
  if (h > 24 || min > 59 || (h === 24 && min > 0)) return null
  if (h === 24) return '23:59'
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`
}

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']

/** "Monday" / "MONDAY" / "mon" -> 1 (0 = Sunday), or null. */
export function weekdayFromName(name: string | null | undefined): number | null {
  const key = (name ?? '').trim().toLowerCase()
  if (key.length < 3) return null
  const index = WEEKDAYS.findIndex((d) => d.startsWith(key))
  return index < 0 ? null : index
}

export interface HoursRow {
  weekday: number
  start: string
  end: string
}

/** One opening-hours row, or null for closed days and unreadable times. Overnight hours end at midnight. */
export function hoursRow(day: string | null | undefined, open: string | null | undefined, close: string | null | undefined): HoursRow | null {
  const weekday = weekdayFromName(day)
  const start = parseWallTime(open)
  const end = parseWallTime(close)
  if (weekday === null || !start || !end) return null
  return { weekday, start, end: end > start ? end : '23:59' }
}

/**
 * A one-line US address into parts: "1101 Marina Village Pkwy, Ste 201, Alameda, CA 94501".
 * Anything it can't place stays in line1, so no text is lost.
 */
export function parseUsAddress(text: string | null | undefined): Address {
  const empty: Address = { line1: null, line2: null, city: null, state: null, postalCode: null, country: 'US' }
  const parts = (text ?? '').split(',').map((p) => p.trim()).filter(Boolean)
  if (!parts.length) return empty
  const stateZip = parts[parts.length - 1].match(/^([A-Za-z]{2})(?:\s+(\d{5}(?:-\d{4})?))?$/)
  if (!stateZip || parts.length < 2) return { ...empty, line1: parts.join(', ') }
  const city = parts[parts.length - 2]
  const street = parts.slice(0, -2)
  return {
    ...empty,
    line1: street[0] ?? null,
    line2: street.length > 1 ? street.slice(1).join(', ') : null,
    city,
    state: stateZip[1].toUpperCase(),
    postalCode: stateZip[2] ?? null,
  }
}

/** A phone number in E.164 (+15550102030), assuming the US for 10-digit numbers; null if unusable. */
export function toE164(phone: string | null | undefined): string | null {
  const raw = (phone ?? '').trim()
  if (!raw) return null
  const digits = raw.replace(/\D/g, '')
  if (raw.startsWith('+')) return /^[1-9]\d{6,14}$/.test(digits) ? `+${digits}` : null
  if (digits.length === 10) return `+1${digits}`
  if (digits.length === 11 && digits.startsWith('1')) return `+${digits}`
  return null
}

/**
 * A deterministic RFC 4122 version-5-style UUID from its parts, so re-running the migration finds
 * the rows it created before instead of making duplicates.
 */
export function stableUuid(...parts: string[]): string {
  const hash = createHash('sha1').update(['inscrivo-legacy', ...parts].join('\u0000')).digest()
  hash[6] = (hash[6] & 0x0f) | 0x50
  hash[8] = (hash[8] & 0x3f) | 0x80
  const hex = hash.subarray(0, 16).toString('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

/** "instagram.com/x", "@x" or "x" for a platform -> a full https URL, or null. */
export function socialUrl(value: string | null | undefined, platform?: 'instagram' | 'tiktok' | 'facebook'): string | null {
  const raw = (value ?? '').trim()
  if (!raw) return null
  if (/^https?:\/\//i.test(raw)) return raw
  if (/^[\w-]+(\.[\w-]+)+\//.test(raw)) return `https://${raw}`
  if (platform && /^@?[\w.]+$/.test(raw)) {
    const handle = raw.replace(/^@/, '')
    return platform === 'tiktok' ? `https://www.tiktok.com/@${handle}` : `https://www.${platform}.com/${handle}`
  }
  return null
}
