import 'server-only'
import { cache } from 'react'
import { createAdminClient } from '@/lib/supabase/admin'
import type { Db } from '@/lib/supabase/types'
import { cachedRead, tags } from '@/lib/cache'
import type { Business } from '@/lib/businesses/model'
import { CATEGORY_COLUMNS, ITEM_COLUMNS, TEMPLATE_COLUMNS, toCatalogItem, toCategory, toTemplate } from './model'
import { catalogPageKind, groupCatalog, isPubliclyListed, type CatalogPageKind, type CatalogSection } from './present'
import type { CatalogCategory, CatalogItem, OptionGroupTemplate } from './schema'
import { isBookableAppointment } from '@/lib/booking/plan'
import { isOrderable } from '@/lib/booking/order'
import { getOrderSetup } from '@/lib/booking/data'

export interface CatalogData {
  categories: CatalogCategory[]
  items: CatalogItem[]
  /** Items at least one active staff member offers (appointments need a provider) */
  itemsWithProvider: string[]
}

/**
 * A business's public catalog: active categories and active, unarchived items (hidden items
 * included, so direct links and /book can still find them). Cached across requests and expired
 * by the editor's actions through the business tag.
 */
export const getPublicCatalog = cache((businessId: string): Promise<CatalogData> =>
  cachedRead(
    async () => {
      const supabase = createAdminClient()
      const [categories, items, offered] = await Promise.all([
        supabase.from('catalog_categories').select(CATEGORY_COLUMNS).eq('business_id', businessId).eq('is_active', true),
        supabase
          .from('catalog_items')
          .select(ITEM_COLUMNS)
          .eq('business_id', businessId)
          .eq('is_active', true)
          .is('archived_at', null),
        supabase.from('staff_services').select('item_id, staff!inner(is_active)').eq('business_id', businessId).eq('staff.is_active', true),
      ])
      if (categories.error) throw new Error(`catalog categories: ${categories.error.message}`)
      if (items.error) throw new Error(`catalog items: ${items.error.message}`)
      if (offered.error) throw new Error(`catalog providers: ${offered.error.message}`)
      return {
        categories: categories.data.map(toCategory),
        items: items.data.map(toCatalogItem),
        itemsWithProvider: [...new Set(offered.data.map((r) => r.item_id))],
      }
    },
    ['public-catalog', businessId],
    { tags: [tags.business(businessId)], revalidate: 3600 },
  )(),
)

export interface PublicCatalogView {
  kind: CatalogPageKind
  sections: CatalogSection[]
  /** Every item a visitor may open, listed or not */
  items: CatalogItem[]
  /** A publicly listed appointment item can be booked online (the site's main button may go to /book) */
  bookable: boolean
  /** A publicly listed preorder item can be ordered for pickup: there are pickup windows (main button may go to /order) */
  orderable: boolean
}

/** The public catalog grouped for the services/menu pages, and which of the two it is. */
export async function getCatalogView(business: Pick<Business, 'id' | 'vertical'>): Promise<PublicCatalogView> {
  const data = await getPublicCatalog(business.id)
  const sections = groupCatalog(data.categories, data.items, 'public')
  const withProvider = new Set(data.itemsWithProvider)
  const bookable = data.items.some((i) => isPubliclyListed(i) && isBookableAppointment(i, withProvider.has(i.id)))
  const orderable = data.items.some((i) => isPubliclyListed(i) && isOrderable(i)) && (await getOrderSetup(business.id)).windows.length > 0
  return { kind: catalogPageKind(business.vertical, data.items.filter(isPubliclyListed)), sections, items: data.items, bookable, orderable }
}

export interface StaffOption {
  id: string
  name: string
  isActive: boolean
}

export interface EditorCatalog extends Omit<CatalogData, 'itemsWithProvider'> {
  templates: OptionGroupTemplate[]
  staff: StaffOption[]
  /** item id -> staff ids that offer it */
  staffByItem: Record<string, string[]>
}

/**
 * Everything the dashboard editor shows (including inactive and archived rows), read with the
 * caller's `ctx.db`: the member's session, so RLS applies, or the service role for an operator.
 */
export async function getEditorCatalog(supabase: Db, businessId: string): Promise<EditorCatalog> {
  const [categories, items, templates, staff, staffServices] = await Promise.all([
    supabase.from('catalog_categories').select(CATEGORY_COLUMNS).eq('business_id', businessId),
    supabase.from('catalog_items').select(ITEM_COLUMNS).eq('business_id', businessId),
    supabase.from('option_group_templates').select(TEMPLATE_COLUMNS).eq('business_id', businessId).order('sort'),
    supabase.from('staff').select('id, name, is_active').eq('business_id', businessId).order('sort'),
    supabase.from('staff_services').select('staff_id, item_id').eq('business_id', businessId),
  ])
  for (const r of [categories, items, templates, staff, staffServices]) if (r.error) throw new Error(`editor catalog: ${r.error.message}`)

  const staffByItem: Record<string, string[]> = {}
  for (const s of staffServices.data ?? []) (staffByItem[s.item_id] ??= []).push(s.staff_id)
  return {
    categories: (categories.data ?? []).map(toCategory),
    items: (items.data ?? []).map(toCatalogItem),
    templates: (templates.data ?? []).flatMap((t) => toTemplate(t) ?? []),
    staff: (staff.data ?? []).map((s) => ({ id: s.id, name: s.name, isActive: s.is_active })),
    staffByItem,
  }
}
