/**
 * Catalog rows as application code sees them: camelCase, JSON columns parsed and defaulted. Every
 * path that loads catalog rows (dashboard, tenant site, booking) maps them through these.
 */
import type { Tables, TablesInsert } from '@/lib/db/types'
import { depositRuleSchema } from '@/lib/booking/settings'
import type { Vertical } from '@/lib/businesses/model'
import {
  BOOKING_MODES,
  PRICE_TYPES,
  customFieldSchema,
  optionGroupSchema,
  parseList,
  photoSchema,
  quantityConstraintsSchema,
  serviceDetailsSchema,
  type BookingMode,
  type CatalogCategory,
  type CatalogItem,
  type ItemInput,
  type OptionGroupTemplate,
  type PriceType,
  type ServiceDetails,
} from './schema'

export const CATEGORY_COLUMNS = 'id, name, description, sort, is_active'
export const ITEM_COLUMNS =
  'id, business_id, category_id, slug, kind, booking_mode, name, description, photos, price_cents, price_type, duration_min, buffer_after_min, available_weekdays, lead_time_min, approval_mode, deposit, option_groups, custom_fields, quantity_constraints, tags, details, featured, sort, is_active, is_visible, archived_at'
export const TEMPLATE_COLUMNS = 'id, category_id, definition, sort'

export type CategoryRow = Pick<Tables<'catalog_categories'>, 'id' | 'name' | 'description' | 'sort' | 'is_active'>
export type ItemRow = Pick<
  Tables<'catalog_items'>,
  | 'id' | 'business_id' | 'category_id' | 'slug' | 'kind' | 'booking_mode' | 'name' | 'description' | 'photos'
  | 'price_cents' | 'price_type' | 'duration_min' | 'buffer_after_min' | 'available_weekdays' | 'lead_time_min'
  | 'approval_mode' | 'deposit' | 'option_groups' | 'custom_fields' | 'quantity_constraints' | 'tags' | 'details'
  | 'featured' | 'sort' | 'is_active' | 'is_visible' | 'archived_at'
>
export type TemplateRow = Pick<Tables<'option_group_templates'>, 'id' | 'category_id' | 'definition' | 'sort'>

const oneOf = <T extends string>(values: readonly T[], value: string, fallback: T): T =>
  (values as readonly string[]).includes(value) ? (value as T) : fallback

export function toCategory(row: CategoryRow): CatalogCategory {
  return { id: row.id, name: row.name, description: row.description, sort: row.sort, isActive: row.is_active }
}

export function toCatalogItem(row: ItemRow): CatalogItem {
  const deposit = depositRuleSchema.safeParse(row.deposit)
  const quantity = quantityConstraintsSchema.safeParse(row.quantity_constraints ?? {})
  const details = row.details ? serviceDetailsSchema.safeParse(row.details) : null
  return {
    id: row.id,
    businessId: row.business_id,
    categoryId: row.category_id,
    slug: row.slug,
    kind: row.kind === 'product' ? 'product' : 'service',
    bookingMode: oneOf<BookingMode>(BOOKING_MODES, row.booking_mode, 'display_only'),
    name: row.name,
    description: row.description,
    photos: parseList(photoSchema, row.photos),
    priceCents: row.price_cents,
    priceType: oneOf<PriceType>(PRICE_TYPES, row.price_type, 'quote'),
    durationMin: row.duration_min,
    bufferAfterMin: row.buffer_after_min,
    availableWeekdays: row.available_weekdays,
    leadTimeMin: row.lead_time_min,
    approvalMode: row.approval_mode === 'auto' || row.approval_mode === 'manual' ? row.approval_mode : null,
    deposit: row.deposit && deposit.success ? deposit.data : null,
    optionGroups: parseList(optionGroupSchema, row.option_groups),
    customFields: parseList(customFieldSchema, row.custom_fields),
    quantityConstraints: quantity.success ? quantity.data : { increment: 1, min: 1, max: null },
    tags: row.tags ?? [],
    details: details?.success ? details.data : null,
    featured: row.featured,
    sort: row.sort,
    isActive: row.is_active,
    isVisible: row.is_visible,
    archivedAt: row.archived_at,
  }
}

export function toTemplate(row: TemplateRow): OptionGroupTemplate | null {
  const parsed = optionGroupSchema.safeParse(row.definition)
  return parsed.success ? { id: row.id, categoryId: row.category_id, definition: parsed.data, sort: row.sort } : null
}

/** Services are booked as appointments or quoted; products are ordered. */
export function kindForMode(mode: BookingMode, vertical: Vertical): 'service' | 'product' {
  if (mode === 'preorder') return 'product'
  if (mode === 'display_only') return vertical === 'food' ? 'product' : 'service'
  return 'service'
}

const DETAIL_LISTS = ['options', 'included', 'notIncluded', 'process'] as const
const DETAIL_TEXTS = ['overview', 'audience', 'timeframe'] as const

/**
 * Service details as stored: text trimmed (blank becomes null), list entries trimmed with blanks
 * dropped (the editor keeps one entry per line, empty lines included), and no details at all
 * when nothing is left, so the item page shows nothing rather than empty headings.
 */
export function normalizeDetails(details: ServiceDetails | null): ServiceDetails | null {
  if (!details) return null
  const out = { ...details }
  for (const key of DETAIL_TEXTS) out[key] = details[key]?.trim() || null
  for (const key of DETAIL_LISTS) out[key] = details[key].map((entry) => entry.trim()).filter(Boolean)
  const empty = DETAIL_TEXTS.every((key) => out[key] === null) && DETAIL_LISTS.every((key) => out[key].length === 0)
  return empty ? null : out
}

/**
 * The editor's input as catalog_items columns. Fields that only make sense for one booking mode
 * are cleared for the others, so switching modes never leaves stale rules behind.
 */
export function itemInputToRow(
  input: ItemInput,
  vertical: Vertical,
): Omit<TablesInsert<'catalog_items'>, 'business_id' | 'slug' | 'sort'> {
  const isAppointment = input.bookingMode === 'appointment'
  const ordersQuantity = input.bookingMode === 'preorder'
  const priced = input.priceType === 'fixed' || input.priceType === 'starting_at'
  return {
    category_id: input.categoryId,
    name: input.name,
    description: input.description?.trim() ? input.description : null,
    kind: kindForMode(input.bookingMode, vertical),
    booking_mode: input.bookingMode,
    price_type: input.priceType,
    price_cents: priced ? input.priceCents : input.priceType === 'free' ? 0 : null,
    // Durations still describe quote and display-only services ("about 2 hours")
    duration_min: input.bookingMode === 'preorder' ? null : input.durationMin,
    buffer_after_min: isAppointment ? input.bufferAfterMin : 0,
    available_weekdays: input.availableWeekdays,
    lead_time_min: input.leadTimeMin,
    approval_mode: input.approvalMode,
    deposit: input.deposit,
    photos: input.photos,
    option_groups: input.bookingMode === 'display_only' ? [] : input.optionGroups.map((g) => ({
      ...g,
      options: g.options.map((o) => ({ ...o, durationDeltaMin: isAppointment ? o.durationDeltaMin : 0 })),
    })),
    custom_fields: input.bookingMode === 'display_only' ? [] : input.customFields,
    quantity_constraints: ordersQuantity ? input.quantityConstraints : { increment: 1, min: 1, max: null },
    tags: input.tags,
    details: normalizeDetails(input.details),
    featured: input.featured,
    is_active: input.isActive,
    is_visible: input.isVisible,
  }
}

/** A stored item back into the editor's input shape (for editing and duplicating). */
export function itemToInput(item: CatalogItem, staffIds: string[] = []): ItemInput {
  return {
    categoryId: item.categoryId,
    name: item.name,
    slug: item.slug,
    description: item.description,
    kind: item.kind,
    bookingMode: item.bookingMode,
    priceType: item.priceType,
    priceCents: item.priceCents,
    durationMin: item.durationMin,
    bufferAfterMin: item.bufferAfterMin,
    availableWeekdays: item.availableWeekdays,
    leadTimeMin: item.leadTimeMin,
    approvalMode: item.approvalMode,
    deposit: item.deposit,
    photos: item.photos,
    optionGroups: item.optionGroups,
    customFields: item.customFields,
    quantityConstraints: item.quantityConstraints,
    tags: item.tags,
    details: item.details,
    featured: item.featured,
    isActive: item.isActive,
    isVisible: item.isVisible,
    staffIds,
  }
}
