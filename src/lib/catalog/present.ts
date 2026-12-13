/**
 * How the catalog is grouped and labelled, shared by the dashboard editor and the tenant site.
 * Pure: no data access, so the rules are unit-tested (present.test.ts).
 */
import type { Vertical } from '@/lib/businesses/model'
import type { Messages } from '@/lib/i18n/messages'
import { fmt } from '@/lib/i18n/locale'
import { formatMoney } from '@/lib/money'
import { slugify } from '@/lib/hosts'
import type { CatalogCategory, CatalogItem } from './schema'

export interface CatalogSection {
  /** null = items without a category ("Other") */
  category: CatalogCategory | null
  items: CatalogItem[]
}

/** On the public site: active, listed and not archived. */
export function isPubliclyListed(item: CatalogItem): boolean {
  return item.isActive && item.isVisible && item.archivedAt === null
}

const bySortThenName = <T extends { sort: number; name: string }>(a: T, b: T) => a.sort - b.sort || a.name.localeCompare(b.name)

/**
 * Items grouped under their categories, both in their saved order. Uncategorized items come last.
 * `audience: 'public'` drops what visitors shouldn't see: hidden, inactive or archived items,
 * inactive categories (with their items) and categories left empty. The editor (`'editor'`) keeps
 * everything except archived items, including empty categories so they can be filled.
 */
export function groupCatalog(
  categories: CatalogCategory[],
  items: CatalogItem[],
  audience: 'public' | 'editor',
): CatalogSection[] {
  const visibleCategories = categories.filter((c) => audience === 'editor' || c.isActive).sort(bySortThenName)
  const known = new Set(categories.map((c) => c.id))
  const included = items.filter((i) => (audience === 'public' ? isPubliclyListed(i) : i.archivedAt === null))

  const sections: CatalogSection[] = visibleCategories.map((category) => ({
    category,
    items: included.filter((i) => i.categoryId === category.id).sort(bySortThenName),
  }))
  // Items whose category is missing (deleted) count as uncategorized; items in a hidden category stay hidden
  const loose = included.filter((i) => i.categoryId === null || !known.has(i.categoryId)).sort(bySortThenName)
  if (loose.length) sections.push({ category: null, items: loose })

  return audience === 'public' ? sections.filter((s) => s.items.length > 0) : sections
}

/** Up to `limit` items for the home page: featured first, then in menu order. */
export function previewItems(sections: CatalogSection[], limit = 6): CatalogItem[] {
  const all = sections.flatMap((s) => s.items)
  const featured = all.filter((i) => i.featured)
  return [...featured, ...all.filter((i) => !i.featured)].slice(0, limit)
}

export type CatalogPageKind = 'services' | 'menu'

/**
 * Whether the public catalog reads as a services list or a menu. Food businesses always get a
 * menu; others get one when most of their items are products or preorders (a florist taking
 * orders), else a services list.
 */
export function catalogPageKind(vertical: Vertical, items: Pick<CatalogItem, 'kind' | 'bookingMode'>[]): CatalogPageKind {
  if (vertical === 'food') return 'menu'
  if (!items.length) return 'services'
  const productLike = items.filter((i) => i.kind === 'product' || i.bookingMode === 'preorder').length
  return productLike * 2 > items.length ? 'menu' : 'services'
}

export function catalogPath(kind: CatalogPageKind, slug?: string): string {
  return slug ? `/${kind}/${slug}` : `/${kind}`
}

/** "$45", "from $60", "Free" or "Price on request". */
export function priceLabel(item: Pick<CatalogItem, 'priceType' | 'priceCents'>, m: Messages, locale: string): string {
  switch (item.priceType) {
    case 'free':
      return m.common.free
    case 'quote':
      return m.common.priceOnRequest
    case 'starting_at':
      return item.priceCents === null ? m.common.priceOnRequest : fmt(m.common.from, { price: formatMoney(item.priceCents, locale) })
    case 'fixed':
      return item.priceCents === null ? m.common.priceOnRequest : formatMoney(item.priceCents, locale)
  }
}

/** "45 min", "1 h", "1 h 30 min". */
export function durationLabel(minutes: number | null, m: Messages): string | null {
  if (!minutes || minutes <= 0) return null
  const h = Math.floor(minutes / 60)
  const min = minutes % 60
  if (h === 0) return fmt(m.common.minutes, { n: min })
  return min === 0 ? fmt(m.common.hours, { h }) : fmt(m.common.hoursMinutes, { h, m: min })
}

/** "+$10" / "−$5" for an option's price change, null when it's free. */
export function deltaLabel(cents: number, locale: string): string | null {
  if (cents === 0) return null
  return `${cents > 0 ? '+' : '−'}${formatMoney(Math.abs(cents), locale)}`
}

/**
 * One line about an item's choices for cards: "Choose nail length · Add-ons available".
 * Required groups are named (they shape the order); optional ones are summarised.
 */
export function optionsSummary(item: Pick<CatalogItem, 'optionGroups'>, m: Messages): string | null {
  const required = item.optionGroups.filter((g) => g.required || g.minSelect > 0)
  const optional = item.optionGroups.length - required.length
  const parts: string[] = []
  if (required.length) parts.push(fmt(m.site.chooseOptions, { list: required.map((g) => g.name.toLowerCase()).join(', ') }))
  if (optional > 0) parts.push(m.site.addOnsAvailable)
  return parts.length ? parts.join(' · ') : null
}

/** The call to action an item offers on the site, or null for display-only items. */
export function itemActionLabel(item: Pick<CatalogItem, 'bookingMode'>, m: Messages): string | null {
  switch (item.bookingMode) {
    case 'appointment':
      return m.site.book
    case 'preorder':
      return m.site.order
    case 'quote_request':
      return m.site.requestQuote
    case 'display_only':
      return null
  }
}

/** A slug from `name` that isn't in `taken`: "gel-manicure", then "gel-manicure-2", ... */
export function uniqueSlug(name: string, taken: Iterable<string>, fallback = 'item'): string {
  const used = new Set(taken)
  const base = slugify(name, 70) || fallback
  if (!used.has(base)) return base
  for (let n = 2; ; n++) {
    const candidate = `${base.slice(0, 70 - String(n).length - 1)}-${n}`
    if (!used.has(candidate)) return candidate
  }
}

/** The ids in `ids` with `id` moved one place up or down; unchanged at either end. */
export function moveId(ids: string[], id: string, direction: -1 | 1): string[] {
  const from = ids.indexOf(id)
  const to = from + direction
  if (from < 0 || to < 0 || to >= ids.length) return ids
  const next = ids.slice()
  ;[next[from], next[to]] = [next[to], next[from]]
  return next
}

/** Photos of listed items, for the gallery (each captioned with its item's name). */
export function catalogPhotos(sections: CatalogSection[]): { path: string; caption: string }[] {
  return sections.flatMap((s) => s.items.flatMap((i) => i.photos.map((p) => ({ path: p.path, caption: i.name }))))
}

export interface PreviewSample {
  name: string
  /** "60 min · $45" */
  meta: string
  /** Button label, or null for display-only items */
  action: string | null
}

/**
 * The item card in the branding editor's live preview: the business's first featured (else
 * first listed) item, or a sample that fits its vertical while the catalog is empty.
 */
export function previewSample(sections: CatalogSection[], vertical: Vertical, m: Messages, locale: string): PreviewSample {
  const [first] = previewItems(sections, 1)
  if (!first) {
    const sample = m.website.sampleItem[vertical]
    return { name: sample.name, meta: sample.meta, action: vertical === 'food' ? m.site.order : m.site.book }
  }
  const meta = [durationLabel(first.durationMin, m), priceLabel(first, m, locale)].filter(Boolean).join(' · ')
  return { name: first.name, meta, action: itemActionLabel(first, m) }
}
