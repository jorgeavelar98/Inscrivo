/**
 * Rows of the legacy tables as scripts/migrate-legacy.ts reads them (legacy_inscrivo.* and
 * legacy_preordy.*, see migration 20261212000001). JSON columns are typed loosely on purpose:
 * old rows don't always match the shapes the old apps declared.
 */

export interface LegacyClient {
  id: string
  slug: string
  name: string
  vertical: string
  owner_name: string | null
  owner_phone: string | null
  owner_emails: string[]
  config: Record<string, unknown>
}

export interface LegacyClientHosting {
  client_id: string
  custom_domain: string | null
}

export interface LegacyVendor {
  id: string
  slug: string
  display_name: string
  bio: string | null
  contact_email: string | null
  phone: string | null
  website: string | null
  address: { formatted?: string } | null
  business_hours: { periods?: { openDay?: string; openTime?: string; closeDay?: string; closeTime?: string }[] } | null
  policies: { items?: { id?: string; title?: string; body?: string; enabled?: boolean; sortOrder?: number }[] } | null
  storefront_theme: { mode?: string; palette?: Record<string, string> } | null
  storefront_config: { logoUrl?: string | null; socialLinks?: Record<string, string | null> } | null
  fulfillment_defaults: {
    maxAdvanceDays?: number
    approvalModeDefault?: string
    leadTimeHoursDefault?: number
    leadTimeUnitDefault?: string
    paymentRequirementDefault?: string
    deposit?: { type?: string; value?: number }
    paymentMethods?: Record<string, { handle?: string; instructions?: string } | null>
  } | null
  pickup_instructions: string | null
  timezone: string
  created_at: string
}

export interface LegacyVendorMember {
  id: string
  vendor_id: string
  user_id: string
  role: string
}

export interface LegacyCategory {
  id: string
  vendor_id: string
  name: string
  sort_order: number
  is_active: boolean
}

export interface LegacyOptionGroup {
  id?: string
  name?: string
  required?: boolean
  minSelect?: number
  maxSelect?: number | null
  options?: { id?: string; label?: string; priceDelta?: number }[]
}

export interface LegacyItem {
  id: string
  vendor_id: string
  category_id: string | null
  title: string
  description: string | null
  pricing: { type?: string; amount?: number } | null
  photos: { url?: string }[] | null
  option_groups: LegacyOptionGroup[] | null
  attached_option_group_ids: string[] | null
  custom_fields: Record<string, unknown>[] | null
  quantity_constraints: { increment?: number; minQuantity?: number; maxQuantity?: number | null } | null
  fulfillment_overrides: { approvalMode?: string; paymentRequirement?: string; leadTimeHours?: number } | null
  is_active: boolean
  created_at: string
}

export interface LegacyCategoryOptionGroup {
  id: string
  vendor_id: string
  category_id: string
  name: string
  required: boolean
  min_select: number
  max_select: number | null
  options: { id?: string; label?: string; priceDelta?: number }[] | null
  sort_order: number
  is_active: boolean
}

export interface LegacyRecurringWindow {
  id: string
  vendor_id: string
  day_of_week: number
  start_time: string
  end_time: string
  capacity_max: number | null
  is_active: boolean
}

export interface LegacyBlockedDate {
  id: string
  vendor_id: string
  blocked_on: string
  reason: string | null
}

export interface LegacyOrderItem {
  itemId?: string
  title?: string
  basePrice?: number
  quantity?: number
  selectedOptions?: { groupName?: string; optionLabel?: string; priceDelta?: number }[]
  customFieldValues?: { fieldId?: string; fieldLabel?: string; type?: string; value?: string }[]
  notes?: string | null
}

export interface LegacyOrder {
  id: string
  vendor_id: string
  customer: { name?: string; email?: string; phone?: string; userId?: string } | null
  status: string
  pickup: { pickupWindowId?: string; startAt?: string; endAt?: string } | null
  pricing_snapshot: { subtotal?: number; vendorAdjustedTotal?: number; adjustmentNote?: string; depositRequiredAmount?: number | null; paymentRequirement?: string } | null
  payment_snapshot: { methodsEnabled?: string[]; depositStatus?: string; depositMarkedReceivedAt?: string } | null
  items_snapshot: LegacyOrderItem[] | null
  customer_notes: string | null
  vendor_message: string | null
  audit: { at?: string; actorType?: string; actorUserId?: string; action?: string; meta?: Record<string, unknown> }[] | null
  created_at: string
}

export interface LegacyLead {
  place_id: string
  client_id: string
}

/** Everything the planner reads, gathered by the script (or built by hand in tests). */
export interface LegacySnapshot {
  clients: LegacyClient[]
  hosting: LegacyClientHosting[]
  vendors: LegacyVendor[]
  vendorMembers: LegacyVendorMember[]
  categories: LegacyCategory[]
  items: LegacyItem[]
  categoryOptionGroups: LegacyCategoryOptionGroup[]
  recurringWindows: LegacyRecurringWindow[]
  /** One-off Preordy windows; the platform has none, so they are only counted */
  oneOffWindowCount: number
  blockedDates: LegacyBlockedDate[]
  orders: LegacyOrder[]
  leads: LegacyLead[]
  /** auth.users (shared by every app on the project): owners by email, customers by id */
  users: { id: string; email: string | null }[]
  /** Files per source bucket (full paths inside the bucket) */
  bucketFiles: Record<string, string[]>
}
