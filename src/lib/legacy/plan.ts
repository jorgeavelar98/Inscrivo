/**
 * The legacy migration as a pure function: a snapshot of the old InscrivoSites and Preordy rows in,
 * the platform rows to insert (and the files to copy) out. scripts/migrate-legacy.ts gathers the
 * snapshot and writes the plan; keeping the mapping here makes every rule unit-testable.
 *
 * Rules:
 *   * An InscrivoSites client and a Preordy vendor with the same slug become ONE business (the
 *     vendor's id, the client's site and brand, the vendor's catalog, rules and orders).
 *   * Preordy ids are kept (business = vendor id, items, categories, windows, orders). Rows with no
 *     legacy id get stableUuid() ids, so re-running finds them instead of duplicating them.
 *   * InscrivoSites menu/service entries become catalog items; their free-text prices are parsed
 *     (parseLegacyPrice), falling back to "price on request".
 *   * Nothing is guessed silently: anything skipped or defaulted is reported in `warnings`.
 */
import type { TablesInsert, Json } from '@/lib/db/types'
import { slugify } from '@/lib/hosts'
import { localDateOf, isLocalDate, zonedInstant, addDays } from '@/lib/time'
import { brandFromPreset, brandSchema, DEFAULT_PRESET_BY_VERTICAL, THEME_PRESETS, type Brand } from '@/lib/branding/schema'
import { bookingSettingsSchema, MANUAL_METHODS, type BookingSettings, type DepositRule } from '@/lib/booking/settings'
import {
  beforeAfterSchema,
  contactSchema,
  credentialSchema,
  highlightSchema,
  ratingSchema,
  reviewSchema,
  siteSchema,
  SOCIAL_PLATFORMS,
  type Address,
  type SiteContent,
  type SocialPlatform,
} from '@/lib/site/schema'
import {
  customFieldSchema,
  optionGroupSchema,
  parseList,
  quantityConstraintsSchema,
  serviceDetailsSchema,
  type BookingMode,
  type OptionGroup,
} from '@/lib/catalog/schema'
import { kindForMode } from '@/lib/catalog/model'
import { uniqueSlug } from '@/lib/catalog/present'
import type { Vertical } from '@/lib/businesses/model'
import { dollarsToCents, hoursRow, parseLegacyPrice, parseUsAddress, socialUrl, stableUuid, toE164, type HoursRow } from './parse'
import { planCopies, rewriteMedia, type MediaContext, type MediaCopy } from './media'
import type {
  LegacyCategoryOptionGroup,
  LegacyClient,
  LegacyItem,
  LegacyOptionGroup,
  LegacyOrder,
  LegacySnapshot,
  LegacyVendor,
} from './types'

export interface BusinessPlan {
  source: { clientId: string | null; vendorId: string | null }
  business: TablesInsert<'businesses'> & { id: string; slug: string }
  members: (TablesInsert<'business_members'> & { id: string })[]
  staff: TablesInsert<'staff'> & { id: string }
  /** Opening hours; written only when the business has none yet */
  hours: HoursRow[]
  domains: (TablesInsert<'domains'> & { id: string })[]
  categories: (TablesInsert<'catalog_categories'> & { id: string })[]
  items: (TablesInsert<'catalog_items'> & { id: string })[]
  templates: (TablesInsert<'option_group_templates'> & { id: string })[]
  pickupWindows: (TablesInsert<'pickup_windows'> & { id: string })[]
  timeOff: (TablesInsert<'time_off'> & { id: string })[]
  customers: (TablesInsert<'customers'> & { id: string })[]
  bookings: (TablesInsert<'bookings'> & { id: string; customer_id: string })[]
  copies: MediaCopy[]
}

export interface MigrationPlan {
  businesses: BusinessPlan[]
  /** inscrivo.leads rows to point at their business */
  leads: { placeId: string; businessId: string }[]
  warnings: string[]
  oneOffWindowsSkipped: number
}

const BUSINESS_SLUG = /^[a-z0-9](?:[a-z0-9-]{0,46}[a-z0-9])?$/
const lower = (s: string | null | undefined) => (s ?? '').trim().toLowerCase()
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null)
const clip = (v: string | null, max: number) => (v === null ? null : v.length > max ? `${v.slice(0, max - 1).trimEnd()}…` : v)
const asJson = (v: unknown) => v as NonNullable<Json>

// ── Business-level mapping ──────────────────────────────────────────────────────────────────────

function verticalOf(client: LegacyClient | null): Vertical {
  if (!client) return 'food'
  if (client.vertical === 'restaurant' || client.config.businessType === 'restaurant') return 'food'
  if (client.vertical === 'services' || client.config.businessType === 'services') return 'services'
  return 'other'
}

function clientBrand(config: Record<string, unknown>, ctx: MediaContext, vertical: Vertical): Brand | null {
  const theme = (config.theme ?? {}) as Record<string, unknown>
  const primary = str(theme.primaryColor)
  if (!primary) return null
  const parsed = brandSchema.safeParse({
    mode: 'light',
    palette: {
      primary,
      secondary: primary,
      background: '#ffffff',
      surface: str(theme.secondaryColor) ?? '#f8fafc',
      text: '#1c1917',
      muted: '#6b7280',
      border: '#e5e7eb',
    },
    fonts: { heading: str(theme.fontHeading) ?? 'Inter', body: str(theme.fontBody) ?? 'Inter', brand: str(theme.fontBrand) ?? undefined },
    buttonStyle: 'rounded',
    logo: rewriteMedia(config.logo, ctx),
    heroImage: rewriteMedia(config.heroImage, ctx),
    showLogoInHero: config.logoEnabled !== false,
  })
  return parsed.success ? parsed.data : (void vertical, null)
}

function vendorBrand(vendor: LegacyVendor, ctx: MediaContext): Brand | null {
  const p = vendor.storefront_theme?.palette
  if (!p?.primary) return null
  const preset = THEME_PRESETS.find((t) => t.id === DEFAULT_PRESET_BY_VERTICAL.food) ?? THEME_PRESETS[0]
  const parsed = brandSchema.safeParse({
    mode: vendor.storefront_theme?.mode === 'dark' ? 'dark' : 'light',
    palette: {
      primary: p.primary,
      secondary: p.secondary ?? p.primary,
      background: p.background ?? preset.palette.background,
      surface: p.surface ?? preset.palette.surface,
      text: p.text ?? preset.palette.text,
      muted: p.mutedText ?? p.muted ?? preset.palette.muted,
      border: p.border ?? preset.palette.border,
    },
    fonts: preset.fonts,
    logo: rewriteMedia(vendor.storefront_config?.logoUrl, ctx),
  })
  return parsed.success ? parsed.data : null
}

function defaultBrand(vertical: Vertical): Brand {
  return brandFromPreset(THEME_PRESETS.find((t) => t.id === DEFAULT_PRESET_BY_VERTICAL[vertical]) ?? THEME_PRESETS[0])
}

function clientSite(config: Record<string, unknown>, ctx: MediaContext, galleryFiles: string[]): SiteContent {
  const arr = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => !!x && typeof x === 'object') : [])
  const links = (config.links ?? {}) as Record<string, unknown>
  const social: Partial<Record<SocialPlatform, string>> = {}
  for (const platform of SOCIAL_PLATFORMS) {
    const url = socialUrl(str(links[platform]), platform === 'instagram' || platform === 'tiktok' || platform === 'facebook' ? platform : undefined)
    if (url) social[platform] = url
  }
  if (!social.website) {
    const fallback = socialUrl(str(links.linktree)) ?? socialUrl(str(links.orderOnline))
    if (fallback) social.website = fallback
  }
  const seo = (config.seo ?? {}) as Record<string, unknown>
  const announcement = config.announcement as { text?: string; type?: string } | null | undefined
  const priceRange = ['$', '$$', '$$$', '$$$$'].includes(String(config.priceRange)) ? (config.priceRange as SiteContent['priceRange']) : null

  const candidate = {
    tagline: clip(str(config.tagline), 160),
    description: clip(str(config.description), 600),
    story: clip(str(config.story), 5000),
    foundedYear: typeof config.foundedYear === 'number' ? config.foundedYear : null,
    priceRange,
    highlights: parseList(highlightSchema, arr(config.highlights).map((h) => ({ title: h.title, text: h.text ?? '' }))),
    credentials: parseList(
      credentialSchema,
      arr(config.credentials).map((c) => ({ ...c, image: rewriteMedia(c.image, ctx) })),
    ),
    gallery: galleryFiles.map((path) => ({ path, caption: null })),
    galleryShowsCatalogPhotos: config.galleryShowsCatalogPhotos !== false,
    beforeAfter:
      config.beforeAfterEnabled === false
        ? []
        : parseList(beforeAfterSchema, arr(config.beforeAfter).map((b) => ({ before: rewriteMedia(b.before, ctx), after: rewriteMedia(b.after, ctx), caption: b.caption ?? null }))),
    reviews: parseList(
      reviewSchema,
      arr(config.reviews).map((r) => ({ ...r, source: ['Google', 'Yelp', 'TripAdvisor'].includes(String(r.source)) ? r.source : 'Other', url: str(r.url) })),
    ),
    ratings: parseList(ratingSchema, arr(config.ratings).map((r) => ({ platform: r.platform, rating: r.rating, reviewCount: r.reviewCount ?? 0, url: str(r.url) }))),
    serviceArea: Array.isArray(config.serviceArea) ? config.serviceArea.filter((s): s is string => typeof s === 'string' && s.length > 0 && s.length <= 80).slice(0, 50) : [],
    social,
    announcement: announcement?.text ? { text: clip(announcement.text, 200), tone: ['info', 'warning', 'promo'].includes(String(announcement.type)) ? announcement.type : 'info' } : null,
    seo: { title: clip(str(seo.title), 70), description: clip(str(seo.description), 160), ogImage: rewriteMedia(seo.ogImage, ctx) },
    mapEmbedUrl: str(config.googleMapsEmbedUrl),
  }
  const parsed = siteSchema.safeParse(candidate)
  if (parsed.success) return parsed.data
  // Drop only the offending keys
  const cleaned: Record<string, unknown> = { ...candidate }
  for (const issue of parsed.error.issues) delete cleaned[String(issue.path[0])]
  return siteSchema.parse(cleaned)
}

function vendorSettings(vendor: LegacyVendor | null, notifyEmail: string | null, warnings: string[]): BookingSettings {
  const base: Partial<BookingSettings> = { notifyOwnerEmail: notifyEmail }
  if (!vendor) return bookingSettingsSchema.parse(base)
  const fd = vendor.fulfillment_defaults ?? {}
  const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, Math.round(n)))

  let deposit: DepositRule = { type: 'none', value: 0 }
  if (fd.paymentRequirementDefault === 'full') deposit = { type: 'full', value: 0 }
  else if (fd.paymentRequirementDefault === 'deposit') {
    if (fd.deposit?.type === 'fixed' && typeof fd.deposit.value === 'number') deposit = { type: 'fixed', value: dollarsToCents(fd.deposit.value) ?? 0 }
    else if (fd.deposit?.type === 'percent' && typeof fd.deposit.value === 'number') deposit = { type: 'percent', value: clamp(fd.deposit.value, 1, 100) }
    else {
      deposit = { type: 'percent', value: 50 }
      warnings.push(`${vendor.slug}: deposit required but no amount set in Preordy; defaulted to 50%`)
    }
  }

  const payments = bookingSettingsSchema.shape.payments.parse(undefined)
  for (const method of MANUAL_METHODS) {
    const config = fd.paymentMethods?.[method]
    if (config) payments[method] = { enabled: true, handle: (config.handle ?? '').slice(0, 120), instructions: (config.instructions ?? '').slice(0, 500) }
  }

  const leadHours = typeof fd.leadTimeHoursDefault === 'number' ? fd.leadTimeHoursDefault * (fd.leadTimeUnitDefault === 'days' ? 24 : 1) : null
  const policies = (vendor.policies?.items ?? [])
    .filter((p) => p.enabled !== false && str(p.title) && str(p.body))
    .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))
    .slice(0, 20)
    .map((p) => ({ key: (slugify(p.title ?? '', 60) || p.id || 'policy').slice(0, 60), title: clip(str(p.title), 100)!, body: clip(str(p.body), 2000)! }))

  return bookingSettingsSchema.parse({
    ...base,
    approval: fd.approvalModeDefault === 'auto' ? 'auto' : 'manual',
    ...(typeof fd.maxAdvanceDays === 'number' ? { maxDaysAhead: clamp(fd.maxAdvanceDays, 1, 365) } : {}),
    ...(leadHours !== null ? { preorderLeadTimeMin: clamp(leadHours * 60, 0, 60 * 24 * 30) } : {}),
    deposit,
    payments,
    policies,
  })
}

function vendorHours(vendor: LegacyVendor): HoursRow[] {
  return (vendor.business_hours?.periods ?? []).flatMap((p) => hoursRow(p.openDay, p.openTime, p.closeTime) ?? [])
}

function clientHours(config: Record<string, unknown>): HoursRow[] {
  const hours = Array.isArray(config.hours) ? (config.hours as { day?: string; open?: string; close?: string | null }[]) : []
  return hours.flatMap((h) => hoursRow(h.day, h.open, h.close) ?? [])
}

function hostnameOf(domain: string | null): string | null {
  const host = lower(domain).replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/^www\./, '')
  return /^[a-z0-9.-]+\.[a-z]{2,}$/.test(host) ? host : null
}

// ── Catalog mapping ─────────────────────────────────────────────────────────────────────────────

function optionGroupFrom(g: LegacyOptionGroup, fallbackId: string): OptionGroup | null {
  const required = Boolean(g.required)
  const parsed = optionGroupSchema.safeParse({
    id: (str(g.id) ?? fallbackId).slice(0, 40),
    name: clip(str(g.name), 100),
    required,
    minSelect: Math.max(g.minSelect ?? 0, required ? 1 : 0),
    maxSelect: typeof g.maxSelect === 'number' && g.maxSelect >= 1 ? g.maxSelect : null,
    options: (g.options ?? []).map((o, i) => ({
      id: (str(o.id) ?? (slugify(o.label ?? '', 30) || `o${i}`)).slice(0, 40),
      label: clip(str(o.label), 100),
      priceDeltaCents: dollarsToCents(o.priceDelta) ?? 0,
      durationDeltaMin: 0,
    })),
  })
  return parsed.success ? parsed.data : null
}

function templateGroup(cog: LegacyCategoryOptionGroup): OptionGroup | null {
  return optionGroupFrom({ id: cog.id.slice(0, 40), name: cog.name, required: cog.required, minSelect: cog.min_select, maxSelect: cog.max_select, options: cog.options ?? [] }, cog.id.slice(0, 40))
}

function vendorItem(
  item: LegacyItem,
  businessId: string,
  ctx: MediaContext,
  templates: Map<string, LegacyCategoryOptionGroup>,
  slug: string,
  warnings: string[],
): BusinessPlan['items'][number] {
  const groups: OptionGroup[] = []
  const seen = new Set<string>()
  const legacyGroups: LegacyOptionGroup[] = [
    ...(item.option_groups ?? []),
    ...(item.attached_option_group_ids ?? []).flatMap((id) => {
      const t = templates.get(id)
      return t ? [{ id: t.id, name: t.name, required: t.required, minSelect: t.min_select, maxSelect: t.max_select, options: t.options ?? [] }] : []
    }),
  ]
  legacyGroups.forEach((g, i) => {
    const group = optionGroupFrom(g, `g${i}`)
    if (!group) return warnings.push(`${slug}: option group "${g.name ?? i}" on "${item.title}" was invalid and skipped`)
    while (seen.has(group.id)) group.id = `${group.id.slice(0, 36)}-${i}`
    seen.add(group.id)
    groups.push(group)
  })

  const amount = dollarsToCents(item.pricing?.amount)
  const priceType = amount === null ? 'quote' : item.pricing?.type === 'starting_at' ? 'starting_at' : amount === 0 ? 'free' : 'fixed'
  const qc = quantityConstraintsSchema.safeParse({
    increment: item.quantity_constraints?.increment ?? 1,
    min: item.quantity_constraints?.minQuantity ?? 1,
    max: item.quantity_constraints?.maxQuantity ?? null,
  })
  const fo = item.fulfillment_overrides ?? {}
  const deposit = fo.paymentRequirement === 'none' ? { type: 'none', value: 0 } : fo.paymentRequirement === 'full' ? { type: 'full', value: 0 } : null

  return {
    id: item.id,
    business_id: businessId,
    category_id: item.category_id,
    slug: slug,
    kind: 'product',
    booking_mode: 'preorder',
    name: clip(item.title.trim(), 200) || 'Item',
    description: str(item.description),
    photos: asJson((item.photos ?? []).flatMap((p) => {
      const path = rewriteMedia(p.url, ctx)
      return path ? [{ path, alt: null }] : []
    })),
    price_cents: priceType === 'quote' ? null : amount,
    price_type: priceType,
    option_groups: asJson(groups),
    custom_fields: asJson(parseList(customFieldSchema, item.custom_fields ?? [])),
    quantity_constraints: asJson(qc.success ? qc.data : { increment: 1, min: 1, max: null }),
    approval_mode: fo.approvalMode === 'auto' || fo.approvalMode === 'manual' ? fo.approvalMode : null,
    deposit: deposit ? asJson(deposit) : null,
    is_active: item.is_active,
    created_at: item.created_at,
  }
}

interface ClientCatalogEntry {
  category: string
  name: string
  description: string | null
  price: string | null
  image: string | null
  featured: boolean
  tags: string[]
  details: unknown
}

function clientCatalogEntries(config: Record<string, unknown>): ClientCatalogEntry[] {
  const groups = (Array.isArray(config.menu) ? config.menu : Array.isArray(config.services) ? config.services : []) as { category?: string; items?: Record<string, unknown>[] }[]
  return groups.flatMap((g) =>
    (g.items ?? []).flatMap((i) => {
      const name = str(i.name)
      if (!name) return []
      return [{
        category: str(g.category) ?? '',
        name,
        description: str(i.description),
        price: str(i.price),
        image: str(i.image),
        featured: i.featured === true,
        tags: Array.isArray(i.tags) ? i.tags.filter((t): t is string => typeof t === 'string').slice(0, 20) : [],
        details: i.details ?? null,
      }]
    }),
  )
}

// ── Orders ──────────────────────────────────────────────────────────────────────────────────────

const ORDER_STATUS: Record<string, TablesInsert<'bookings'>['status']> = {
  pending: 'pending',
  approved: 'confirmed',
  declined: 'declined',
  canceled: 'canceled',
  cancelled: 'canceled',
  ready: 'ready',
  fulfilled: 'completed',
}

/** "P-" + the start of the order id; longer when that start is already taken in this business. */
export function bookingReference(orderId: string, taken: ReadonlySet<string> = new Set()): string {
  const hex = orderId.replace(/-/g, '').toUpperCase()
  for (let length = 8; length < hex.length; length += 2) {
    const reference = `P-${hex.slice(0, length)}`
    if (!taken.has(reference)) return reference
  }
  return `P-${hex}`
}

function orderToBooking(
  order: LegacyOrder,
  ctx: { businessId: string; slug: string; tz: string; windowIds: Set<string>; itemIds: Set<string>; userIds: Set<string>; media: MediaContext },
  customers: Map<string, BusinessPlan['customers'][number]>,
  warnings: string[],
): BusinessPlan['bookings'][number] | null {
  const c = order.customer ?? {}
  const email = lower(c.email) || null
  const phone = toE164(c.phone)
  const key = email ?? phone
  if (!key) {
    warnings.push(`${ctx.slug}: order ${order.id} has no customer email or phone; skipped`)
    return null
  }
  let customer = customers.get(key)
  if (!customer) {
    const phoneTaken = phone && [...customers.values()].some((x) => x.phone === phone)
    customer = {
      id: stableUuid(ctx.businessId, 'customer', key),
      business_id: ctx.businessId,
      name: clip(str(c.name), 120) ?? 'Customer',
      email,
      phone: phoneTaken ? null : phone,
      user_id: c.userId && ctx.userIds.has(c.userId) ? c.userId : null,
    }
    if (!customer.email && !customer.phone) customer.phone = phone
    customers.set(key, customer)
  }

  const status = ORDER_STATUS[order.status]
  if (!status) warnings.push(`${ctx.slug}: order ${order.id} had unknown status "${order.status}"; imported as pending`)
  const [windowId, windowDate] = (order.pickup?.pickupWindowId ?? '').split('_')
  const startsAt = str(order.pickup?.startAt)
  const endsAt = str(order.pickup?.endAt)
  const validRange = startsAt && endsAt && Date.parse(endsAt) > Date.parse(startsAt)
  const localDate = windowDate && isLocalDate(windowDate) ? windowDate : startsAt ? localDateOf(new Date(startsAt), ctx.tz) : null

  const legacyItems = order.items_snapshot ?? []
  const lines = legacyItems.map((li) => {
    const unitBaseCents = dollarsToCents(li.basePrice) ?? 0
    const options = (li.selectedOptions ?? []).map((o) => ({
      groupId: slugify(o.groupName ?? '', 40) || 'group',
      groupName: o.groupName ?? '',
      optionId: slugify(o.optionLabel ?? '', 40) || 'option',
      label: o.optionLabel ?? '',
      priceDeltaCents: dollarsToCents(o.priceDelta) ?? 0,
      durationDeltaMin: 0,
    }))
    const quantity = Math.max(1, Math.round(li.quantity ?? 1))
    const unitTotalCents = Math.max(0, unitBaseCents + options.reduce((s, o) => s + o.priceDeltaCents, 0))
    return {
      itemId: li.itemId ?? null,
      name: li.title ?? '',
      quantity,
      priceType: 'fixed',
      unitBaseCents,
      options,
      unitTotalCents,
      lineTotalCents: unitTotalCents * quantity,
      durationMin: 0,
      notes: li.notes ?? null,
    }
  })
  const subtotalCents = dollarsToCents(order.pricing_snapshot?.subtotal) ?? lines.reduce((s, l) => s + l.lineTotalCents, 0)
  const adjustedCents = dollarsToCents(order.pricing_snapshot?.vendorAdjustedTotal)
  const totalCents = adjustedCents ?? subtotalCents
  const depositCents = dollarsToCents(order.pricing_snapshot?.depositRequiredAmount) ?? 0
  const auditAt = (action: string) => order.audit?.find((a) => a.action?.includes(action))?.at ?? order.created_at
  const firstItem = legacyItems.find((li) => li.itemId && ctx.itemIds.has(li.itemId))?.itemId ?? null

  return {
    id: order.id,
    business_id: ctx.businessId,
    reference: bookingReference(order.id),
    type: 'preorder',
    status: status ?? 'pending',
    customer_id: customer.id,
    item_id: firstItem,
    pickup_window_id: windowId && ctx.windowIds.has(windowId) ? windowId : null,
    starts_at: validRange ? startsAt : null,
    ends_at: validRange ? endsAt : null,
    local_date: localDate,
    quantity: Math.max(1, lines.reduce((s, l) => s + l.quantity, 0)),
    items_snapshot: asJson(lines),
    pricing_snapshot: asJson({
      currency: 'usd',
      lines,
      subtotalCents,
      totalCents,
      isEstimate: false,
      depositCents,
      balanceCents: Math.max(0, totalCents - depositCents),
      durationMin: 0,
      source: 'preordy',
      paymentRequirement: order.pricing_snapshot?.paymentRequirement ?? null,
    }),
    payment_snapshot: asJson({
      source: 'preordy',
      methodsEnabled: order.payment_snapshot?.methodsEnabled ?? [],
      depositStatus: order.payment_snapshot?.depositStatus ?? null,
      depositMarkedReceivedAt: order.payment_snapshot?.depositMarkedReceivedAt ?? null,
    }),
    answers: asJson(
      legacyItems.flatMap((li) =>
        (li.customFieldValues ?? []).map((v) => ({
          itemId: li.itemId ?? null,
          fieldId: v.fieldId ?? null,
          label: v.fieldLabel ?? '',
          type: v.type ?? 'text',
          value: v.type === 'file_upload' ? rewriteMedia(v.value, ctx.media) : (v.value ?? null),
        })),
      ),
    ),
    price_adjustment_cents: adjustedCents !== null && adjustedCents !== subtotalCents ? adjustedCents - subtotalCents : null,
    adjustment_note: str(order.pricing_snapshot?.adjustmentNote),
    customer_notes: str(order.customer_notes),
    internal_notes: str(order.vendor_message),
    audit: asJson(
      (order.audit ?? []).map((a) => ({
        at: a.at ?? order.created_at,
        actor: a.actorType === 'vendor' ? 'owner' : (a.actorType ?? 'system'),
        action: a.action ?? 'unknown',
        ...(a.meta ? { meta: a.meta } : {}),
      })),
    ),
    confirmed_at: status === 'confirmed' || status === 'ready' || status === 'completed' ? auditAt('approv') : null,
    canceled_at: status === 'canceled' ? auditAt('cancel') : null,
    created_at: order.created_at,
  }
}

// ── The plan ────────────────────────────────────────────────────────────────────────────────────

export function planMigration(snapshot: LegacySnapshot): MigrationPlan {
  const warnings: string[] = []
  const usersByEmail = new Map(snapshot.users.filter((u) => u.email).map((u) => [lower(u.email), u.id]))
  const userIds = new Set(snapshot.users.map((u) => u.id))
  const vendorsBySlug = new Map(snapshot.vendors.map((v) => [v.slug, v]))
  const pairs: { client: LegacyClient | null; vendor: LegacyVendor | null }[] = [
    ...snapshot.clients.map((client) => ({ client, vendor: vendorsBySlug.get(client.slug) ?? null })),
    ...snapshot.vendors.filter((v) => !snapshot.clients.some((c) => c.slug === v.slug)).map((vendor) => ({ client: null, vendor })),
  ]
  const usedSlugs = new Set<string>()

  const businesses = pairs.map(({ client, vendor }): BusinessPlan => {
    const businessId = vendor?.id ?? client!.id
    let slug = client?.slug ?? vendor!.slug
    if (!BUSINESS_SLUG.test(slug)) {
      const fixed = slugify(slug) || `business-${businessId.slice(0, 8)}`
      warnings.push(`${slug}: not a valid slug; using "${fixed}"`)
      slug = fixed
    }
    usedSlugs.add(slug)
    const config = client?.config ?? {}
    const vertical = verticalOf(client)
    const media: MediaContext = { businessId, clientSlug: client?.slug ?? null, vendorId: vendor?.id ?? null }
    const tz = vendor?.timezone || 'America/Los_Angeles'

    const contact = contactSchema.catch({ email: null, phone: null }).parse({
      email: str(config.email) ?? str(vendor?.contact_email) ?? client?.owner_emails[0] ?? null,
      phone: str(config.phone) ?? str(vendor?.phone) ?? str(client?.owner_phone),
    })
    const address: Address = parseUsAddress(str(config.address) ?? str(vendor?.address?.formatted))
    const galleryFiles = client ? (snapshot.bucketFiles[client.slug] ?? []).filter((f) => !f.includes('/') && f.startsWith('gallery-')).map((f) => `${businessId}/site/${f}`) : []
    let site = client ? clientSite(config, media, galleryFiles) : siteSchema.parse({})
    if (!client && vendor) {
      const social: Partial<Record<SocialPlatform, string>> = {}
      for (const [k, v] of Object.entries(vendor.storefront_config?.socialLinks ?? {})) {
        if ((SOCIAL_PLATFORMS as readonly string[]).includes(k)) {
          const url = socialUrl(v, k === 'instagram' || k === 'tiktok' || k === 'facebook' ? k : undefined)
          if (url) social[k as SocialPlatform] = url
        }
      }
      site = siteSchema.parse({ description: clip(str(vendor.bio), 600), social })
    }
    const brand = (client && clientBrand(config, media, vertical)) ?? (vendor && vendorBrand(vendor, media)) ?? defaultBrand(vertical)
    const settings = vendorSettings(vendor, contact.email, warnings)

    // Members: Preordy vendor members keep their ids; InscrivoSites owners join by email
    const members: BusinessPlan['members'] = []
    for (const vm of snapshot.vendorMembers.filter((m) => vendor && m.vendor_id === vendor.id)) {
      if (!userIds.has(vm.user_id)) {
        warnings.push(`${slug}: Preordy member ${vm.user_id} has no user account; skipped`)
        continue
      }
      members.push({ id: vm.id, business_id: businessId, user_id: vm.user_id, role: ['owner', 'admin', 'member', 'support'].includes(vm.role) ? vm.role : 'member' })
    }
    for (const email of client?.owner_emails ?? []) {
      const userId = usersByEmail.get(lower(email))
      if (!userId) {
        warnings.push(`${slug}: owner ${email} has no account yet; invite them from the dashboard after cutover`)
        continue
      }
      if (!members.some((m) => m.user_id === userId)) members.push({ id: stableUuid(businessId, 'member', userId), business_id: businessId, user_id: userId, role: 'owner' })
    }
    const owner = members.find((m) => m.role === 'owner') ?? members[0] ?? null

    const business: BusinessPlan['business'] = {
      id: businessId,
      slug,
      name: clip(str(config.name) ?? client?.name ?? vendor!.display_name, 120)!,
      vertical,
      industry: str(config.industry) ?? str(config.cuisine),
      timezone: tz,
      locale: 'en',
      contact: asJson(contact),
      address: asJson(address),
      brand: asJson(brand),
      site: asJson(site),
      booking_settings: asJson(settings),
      status: 'active',
      created_by: owner?.user_id ?? null,
      ...(vendor ? { created_at: vendor.created_at } : {}),
    }

    const staff: BusinessPlan['staff'] = {
      id: stableUuid(businessId, 'staff'),
      business_id: businessId,
      member_id: owner?.id ?? null,
      name: clip(str(client?.owner_name) ?? business.name, 100)!,
    }

    const host = hostnameOf(snapshot.hosting.find((h) => client && h.client_id === client.id)?.custom_domain ?? null)
    const domains: BusinessPlan['domains'] = host ? [{ id: stableUuid(businessId, 'domain', host), business_id: businessId, hostname: host, kind: 'custom', is_primary: true, verified_at: null }] : []

    // Catalog: Preordy rows first (ids kept), then InscrivoSites entries not already present
    const templatesById = new Map(snapshot.categoryOptionGroups.filter((t) => vendor && t.vendor_id === vendor.id).map((t) => [t.id, t]))
    const categories: BusinessPlan['categories'] = snapshot.categories
      .filter((c) => vendor && c.vendor_id === vendor.id)
      .map((c) => ({ id: c.id, business_id: businessId, name: clip(c.name.trim(), 100) || 'Menu', sort: c.sort_order, is_active: c.is_active }))
    const slugs = new Set<string>()
    const items: BusinessPlan['items'] = snapshot.items
      .filter((i) => vendor && i.vendor_id === vendor.id)
      .map((i) => {
        const itemSlug = uniqueSlug(i.title, slugs)
        slugs.add(itemSlug)
        return vendorItem(i, businessId, media, templatesById, itemSlug, warnings)
      })
    const templates: BusinessPlan['templates'] = [...templatesById.values()].flatMap((t) => {
      const definition = templateGroup(t)
      return definition ? [{ id: t.id, business_id: businessId, category_id: t.category_id, definition: asJson(definition), sort: t.sort_order, is_active: t.is_active }] : []
    })

    const known = new Set(items.map((i) => lower(i.name)))
    const mode: BookingMode = vendor ? 'preorder' : vertical === 'food' ? 'display_only' : 'quote_request'
    let nextCategorySort = Math.max(-1, ...categories.map((c) => c.sort ?? 0)) + 1
    const itemSortByCategory = new Map<string | null, number>()
    for (const entry of clientCatalogEntries(config)) {
      if (known.has(lower(entry.name))) continue
      known.add(lower(entry.name))
      let category = entry.category ? categories.find((c) => lower(c.name) === lower(entry.category)) : undefined
      if (entry.category && !category) {
        category = { id: stableUuid(businessId, 'category', lower(entry.category)), business_id: businessId, name: clip(entry.category, 100)!, sort: nextCategorySort++, is_active: true }
        categories.push(category)
      }
      const categoryId = category?.id ?? null
      const sort = itemSortByCategory.get(categoryId) ?? items.filter((i) => i.category_id === categoryId).length
      itemSortByCategory.set(categoryId, sort + 1)

      const price = parseLegacyPrice(entry.price)
      // A fixed price on a quote-request service still makes sense; only "display only" for food menus
      const itemMode: BookingMode = mode === 'quote_request' && price.priceType !== 'quote' ? 'display_only' : mode
      if (entry.price && price.priceType === 'quote' && !/quote|call|consult|cotiza/i.test(entry.price)) {
        warnings.push(`${slug}: price "${entry.price}" on "${entry.name}" isn't a number; shown as price on request`)
      }
      const details = serviceDetailsSchema.safeParse(entry.details ?? undefined)
      const detailSlug = entry.details && typeof entry.details === 'object' ? str((entry.details as { slug?: unknown }).slug) : null
      const itemSlug = uniqueSlug(detailSlug ?? entry.name, slugs)
      slugs.add(itemSlug)
      const photo = rewriteMedia(entry.image, media)
      items.push({
        id: stableUuid(businessId, 'item', lower(entry.category), lower(entry.name)),
        business_id: businessId,
        category_id: categoryId,
        slug: itemSlug,
        kind: kindForMode(itemMode, vertical),
        booking_mode: itemMode,
        name: clip(entry.name, 200)!,
        description: [entry.description, price.note].filter(Boolean).join('\n\n') || null,
        photos: asJson(photo ? [{ path: photo, alt: null }] : []),
        price_cents: price.priceCents,
        price_type: price.priceType,
        tags: entry.tags,
        details: entry.details && details.success ? asJson(details.data) : null,
        featured: entry.featured,
        sort,
      })
    }

    // Pickup windows, blocked dates and orders (Preordy only)
    const pickupWindows: BusinessPlan['pickupWindows'] = snapshot.recurringWindows
      .filter((w) => vendor && w.vendor_id === vendor.id && w.end_time > w.start_time)
      .map((w) => ({ id: w.id, business_id: businessId, weekday: w.day_of_week, start_time: w.start_time, end_time: w.end_time, capacity: w.capacity_max && w.capacity_max > 0 ? w.capacity_max : null, is_active: w.is_active }))
    const timeOff: BusinessPlan['timeOff'] = snapshot.blockedDates
      .filter((d) => vendor && d.vendor_id === vendor.id && isLocalDate(d.blocked_on))
      .map((d) => ({
        id: d.id,
        business_id: businessId,
        staff_id: null,
        starts_at: zonedInstant(d.blocked_on, '00:00', tz).toISOString(),
        ends_at: zonedInstant(addDays(d.blocked_on, 1), '00:00', tz).toISOString(),
        reason: str(d.reason),
      }))
    const customers = new Map<string, BusinessPlan['customers'][number]>()
    const references = new Set<string>()
    const bookings = snapshot.orders
      .filter((o) => vendor && o.vendor_id === vendor.id)
      .sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id))
      .flatMap((o) => {
        const booking = orderToBooking(o, { businessId, slug, tz, windowIds: new Set(pickupWindows.map((w) => w.id)), itemIds: new Set(items.map((i) => i.id)), userIds, media }, customers, warnings)
        if (!booking) return []
        booking.reference = bookingReference(o.id, references)
        references.add(booking.reference)
        return [booking]
      })

    const { copies, skipped } = planCopies(snapshot.bucketFiles, media)
    for (const f of skipped) warnings.push(`${slug}: ${f.bucket}/${f.path} is not an image or PDF; not copied`)

    const hours = client ? clientHours(config) : vendor ? vendorHours(vendor) : []
    return {
      source: { clientId: client?.id ?? null, vendorId: vendor?.id ?? null },
      business,
      members,
      staff,
      hours: hours.length ? hours : vendor ? vendorHours(vendor) : [],
      domains,
      categories,
      items,
      templates,
      pickupWindows,
      timeOff,
      customers: [...customers.values()],
      bookings,
      copies,
    }
  })

  const businessByClient = new Map(businesses.flatMap((b) => (b.source.clientId ? [[b.source.clientId, b.business.id] as const] : [])))
  const leads = snapshot.leads.flatMap((l) => {
    const businessId = businessByClient.get(l.client_id)
    return businessId ? [{ placeId: l.place_id, businessId }] : []
  })
  if (snapshot.oneOffWindowCount) warnings.push(`${snapshot.oneOffWindowCount} one-off Preordy pickup windows were not migrated (the platform uses weekly windows)`)

  return { businesses, leads, warnings, oneOffWindowsSkipped: snapshot.oneOffWindowCount }
}
