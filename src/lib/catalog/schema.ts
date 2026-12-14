/**
 * Catalog shapes: the JSON columns of catalog_items (option groups, custom fields, quantity
 * constraints, details) and the editor's input. One model covers services and menu items:
 * `booking_mode` picks the flow (appointment, preorder, quote request, display only).
 */
import { z } from 'zod'
import { depositRuleSchema } from '@/lib/booking/settings'

export const BOOKING_MODES = ['appointment', 'preorder', 'quote_request', 'display_only'] as const
export type BookingMode = (typeof BOOKING_MODES)[number]
export const PRICE_TYPES = ['fixed', 'starting_at', 'free', 'quote'] as const
export type PriceType = (typeof PRICE_TYPES)[number]

const id = z.string().min(1).max(40)

function hasDuplicates(values: string[]): boolean {
  return new Set(values).size !== values.length
}

export const optionSchema = z.object({
  id,
  label: z.string().min(1).max(100),
  priceDeltaCents: z.number().int().min(-1_000_000).max(1_000_000).default(0),
  /** Add-ons that take time make the appointment longer */
  durationDeltaMin: z.number().int().min(0).max(600).default(0),
})
export type Option = z.infer<typeof optionSchema>

export const optionGroupSchema = z
  .object({
    id,
    name: z.string().min(1).max(100),
    required: z.boolean().default(false),
    minSelect: z.number().int().min(0).default(0),
    /** null = no limit */
    maxSelect: z.number().int().min(1).nullable().default(null),
    options: z.array(optionSchema).min(1).max(50),
  })
  .refine((g) => g.maxSelect === null || g.maxSelect >= g.minSelect, { message: 'Max must be at least min', path: ['maxSelect'] })
export type OptionGroup = z.infer<typeof optionGroupSchema>

/** The most files one question can take (photo references and the like). */
export const MAX_FILES_PER_QUESTION = 5

export const CUSTOM_FIELD_TYPES = ['text', 'textarea', 'file_upload', 'alphanumeric'] as const
export type CustomFieldType = (typeof CUSTOM_FIELD_TYPES)[number]

export const customFieldSchema = z.object({
  id,
  label: z.string().min(1).max(100),
  type: z.enum(CUSTOM_FIELD_TYPES),
  required: z.boolean().default(false),
  placeholder: z.string().max(200).nullable().default(null),
  helpText: z.string().max(300).nullable().default(null),
  maxLength: z.number().int().min(1).max(5000).nullable().default(null),
  /** File questions: how many files a customer may attach (existing questions allow one) */
  maxFiles: z.number().int().min(1).max(MAX_FILES_PER_QUESTION).default(1),
})
export type CustomField = z.infer<typeof customFieldSchema>

export const quantityConstraintsSchema = z
  .object({
    increment: z.number().int().min(1).default(1),
    min: z.number().int().min(1).default(1),
    max: z.number().int().min(1).nullable().default(null),
  })
  .refine((q) => q.max === null || q.max >= q.min, { message: 'Max must be at least min', path: ['max'] })
export type QuantityConstraints = z.infer<typeof quantityConstraintsSchema>

export const serviceDetailsSchema = z.object({
  overview: z.string().max(5000).nullable().default(null),
  options: z.array(z.string().max(200)).max(30).default([]),
  included: z.array(z.string().max(200)).max(30).default([]),
  notIncluded: z.array(z.string().max(200)).max(30).default([]),
  audience: z.string().max(500).nullable().default(null),
  timeframe: z.string().max(200).nullable().default(null),
  process: z.array(z.string().max(300)).max(20).default([]),
})
export type ServiceDetails = z.infer<typeof serviceDetailsSchema>

export const photoSchema = z.object({ path: z.string().min(1).max(500), alt: z.string().max(200).nullable().default(null) })
export type Photo = z.infer<typeof photoSchema>

export const categoryInputSchema = z.object({
  name: z.string().trim().min(1).max(100),
  description: z.string().max(500).nullable().default(null),
  isActive: z.boolean().default(true),
})
export type CategoryInput = z.infer<typeof categoryInputSchema>

export const itemInputSchema = z
  .object({
    categoryId: z.string().uuid().nullable(),
    name: z.string().trim().min(1).max(200),
    slug: z.string().regex(/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/).max(80).optional(),
    description: z.string().max(4000).nullable().default(null),
    kind: z.enum(['service', 'product']),
    bookingMode: z.enum(BOOKING_MODES),
    priceType: z.enum(PRICE_TYPES),
    priceCents: z.number().int().min(0).max(100_000_000).nullable(),
    durationMin: z.number().int().min(5).max(1440).nullable(),
    bufferAfterMin: z.number().int().min(0).max(480).default(0),
    availableWeekdays: z.array(z.number().int().min(0).max(6)).max(7).nullable().default(null),
    leadTimeMin: z.number().int().min(0).nullable().default(null),
    approvalMode: z.enum(['auto', 'manual']).nullable().default(null),
    deposit: depositRuleSchema.nullable().default(null),
    photos: z.array(photoSchema).max(12).default([]),
    optionGroups: z.array(optionGroupSchema).max(20).default([]),
    customFields: z.array(customFieldSchema).max(20).default([]),
    quantityConstraints: quantityConstraintsSchema.default({ increment: 1, min: 1, max: null }),
    tags: z.array(z.string().max(40)).max(20).default([]),
    details: serviceDetailsSchema.nullable().default(null),
    featured: z.boolean().default(false),
    isActive: z.boolean().default(true),
    /** Listed on the public services/menu pages (a hidden item can still be booked by link) */
    isVisible: z.boolean().default(true),
    staffIds: z.array(z.string().uuid()).default([]),
  })
  .refine((i) => i.bookingMode !== 'appointment' || i.durationMin !== null, {
    message: 'Appointments need a duration',
    path: ['durationMin'],
  })
  .refine((i) => !['fixed', 'starting_at'].includes(i.priceType) || i.priceCents !== null, {
    message: 'Enter a price',
    path: ['priceCents'],
  })
  .refine((i) => !hasDuplicates(i.optionGroups.map((g) => g.id)), { message: 'Duplicate option group', path: ['optionGroups'] })
  .refine((i) => i.optionGroups.every((g) => !hasDuplicates(g.options.map((o) => o.id))), { message: 'Duplicate option', path: ['optionGroups'] })
  .refine((i) => !hasDuplicates(i.customFields.map((f) => f.id)), { message: 'Duplicate question', path: ['customFields'] })
export type ItemInput = z.infer<typeof itemInputSchema>

/** A catalog item as the app uses it (camelCase, JSON columns parsed). */
export interface CatalogItem {
  id: string
  businessId: string
  categoryId: string | null
  slug: string
  kind: 'service' | 'product'
  bookingMode: BookingMode
  name: string
  description: string | null
  photos: Photo[]
  priceCents: number | null
  priceType: PriceType
  durationMin: number | null
  bufferAfterMin: number
  availableWeekdays: number[] | null
  leadTimeMin: number | null
  approvalMode: 'auto' | 'manual' | null
  deposit: z.infer<typeof depositRuleSchema> | null
  optionGroups: OptionGroup[]
  customFields: CustomField[]
  quantityConstraints: QuantityConstraints
  tags: string[]
  details: ServiceDetails | null
  featured: boolean
  sort: number
  isActive: boolean
  isVisible: boolean
  archivedAt: string | null
}

export interface CatalogCategory {
  id: string
  name: string
  description: string | null
  sort: number
  isActive: boolean
}

/** Parses a JSON column with a schema; invalid entries are dropped rather than failing the page. */
export function parseList<T>(schema: z.ZodType<T>, value: unknown): T[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((v) => {
    const r = schema.safeParse(v)
    return r.success ? [r.data] : []
  })
}

/** A reusable option group (option_group_templates), applied to items as a copy. */
export interface OptionGroupTemplate {
  id: string
  categoryId: string | null
  definition: OptionGroup
  sort: number
}

/** Short random id for option groups, options and custom fields. */
export function newId(prefix = ''): string {
  return prefix + Math.random().toString(36).slice(2, 10)
}
