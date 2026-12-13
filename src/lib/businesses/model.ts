/**
 * The Business as application code sees it: JSON columns parsed and defaulted. Every server path
 * that loads a business row maps it through `toBusiness`.
 */
import type { Tables } from '@/lib/db/types'
import { parseBrand, type Brand } from '@/lib/branding/schema'
import { parseSite, contactSchema, addressSchema, type SiteContent, type Contact, type Address } from '@/lib/site/schema'
import { parseBookingSettings, type BookingSettings } from '@/lib/booking/settings'
import { getEntitlements, type Entitlements } from '@/lib/entitlements'
import type { Locale } from '@/lib/i18n/locale'

export const VERTICALS = ['food', 'beauty', 'services', 'other'] as const
export type Vertical = (typeof VERTICALS)[number]

export interface Business {
  id: string
  slug: string
  name: string
  vertical: Vertical
  industry: string | null
  timezone: string
  locale: Locale
  contact: Contact
  address: Address
  brand: Brand
  site: SiteContent
  bookingSettings: BookingSettings
  plan: string
  entitlements: Entitlements
  status: 'draft' | 'active' | 'suspended'
  createdAt: string
}

export const BUSINESS_COLUMNS =
  'id, slug, name, vertical, industry, timezone, locale, contact, address, brand, site, booking_settings, plan, entitlements, status, created_at'

export type BusinessRow = Pick<
  Tables<'businesses'>,
  'id' | 'slug' | 'name' | 'vertical' | 'industry' | 'timezone' | 'locale' | 'contact' | 'address' | 'brand' | 'site' | 'booking_settings' | 'plan' | 'entitlements' | 'status' | 'created_at'
>

export function toBusiness(row: BusinessRow): Business {
  const vertical = (VERTICALS as readonly string[]).includes(row.vertical) ? (row.vertical as Vertical) : 'other'
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    vertical,
    industry: row.industry,
    timezone: row.timezone,
    locale: row.locale === 'es' ? 'es' : 'en',
    contact: contactSchema.catch({ email: null, phone: null }).parse(row.contact ?? {}),
    address: addressSchema.catch(addressSchema.parse({})).parse(row.address ?? {}),
    brand: parseBrand(row.brand, vertical),
    site: parseSite(row.site),
    bookingSettings: parseBookingSettings(row.booking_settings),
    plan: row.plan,
    entitlements: getEntitlements(row.plan, row.entitlements),
    status: row.status as Business['status'],
    createdAt: row.created_at,
  }
}
