import 'server-only'
import { cache } from 'react'
import { unstable_cache } from 'next/cache'
import { createAdminClient } from '@/lib/supabase/admin'
import type { Db } from '@/lib/supabase/types'
import { tags } from '@/lib/cache'
import type { Business } from '@/lib/businesses/model'
import { CATEGORY_COLUMNS, ITEM_COLUMNS, TEMPLATE_COLUMNS, toCatalogItem, toCategory, toTemplate } from './model'
import { catalogPageKind, catalogPhotos, groupCatalog, isPubliclyListed, type CatalogPageKind, type CatalogSection } from './present'
import type { CatalogCategory, CatalogItem, OptionGroupTemplate } from './schema'

export interface CatalogData {
  categories: CatalogCategory[]
  items: CatalogItem[]
}

/**
 * A business's public catalog: active categories and active, unarchived items (hidden items
 * included, so direct links and /book can still find them). Cached across requests and expired
 * by the editor's actions through the business tag.
 */
export const getPublicCatalog = cache((businessId: string): Promise<CatalogData> =>
  unstable_cache(
    async () => {
      const supabase = createAdminClient()
      const [categories, items] = await Promise.all([
        supabase.from('catalog_categories').select(CATEGORY_COLUMNS).eq('business_id', businessId).eq('is_active', true),
        supabase
          .from('catalog_items')
          .select(ITEM_COLUMNS)
          .eq('business_id', businessId)
          .eq('is_active', true)
          .is('archived_at', null),
      ])
      if (categories.error) throw new Error(`catalog categories: ${categories.error.message}`)
      if (items.error) throw new Error(`catalog items: ${items.error.message}`)
      return { categories: categories.data.map(toCategory), items: items.data.map(toCatalogItem) }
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
}

/** The public catalog grouped for the services/menu pages, and which of the two it is. */
export async function getCatalogView(business: Pick<Business, 'id' | 'vertical'>): Promise<PublicCatalogView> {
  const data = await getPublicCatalog(business.id)
  const sections = groupCatalog(data.categories, data.items, 'public')
  return { kind: catalogPageKind(business.vertical, data.items.filter(isPubliclyListed)), sections, items: data.items }
}

export interface StaffOption {
  id: string
  name: string
  isActive: boolean
}

export interface EditorCatalog extends CatalogData {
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

/** What the site nav needs to know about the catalog. */
export function catalogNavOptions(view: PublicCatalogView): { catalog: CatalogPageKind | null; catalogPhotos: number } {
  return { catalog: view.sections.length ? view.kind : null, catalogPhotos: catalogPhotos(view.sections).length }
}
