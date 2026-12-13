'use server'

import { z } from 'zod'
import { createClient } from '@/lib/supabase/server'
import { requireBusinessAccess } from '@/lib/auth/access'
import { ActionError, check, parseInput, runAction } from '@/lib/actions'
import { expireBusiness } from '@/lib/cache'
import { ITEM_COLUMNS, itemInputToRow, toCatalogItem } from './model'
import { uniqueSlug } from './present'
import { categoryInputSchema, itemInputSchema, newId, optionGroupSchema, type OptionGroup } from './schema'

/**
 * Catalog editor actions. Each checks `catalog:write`, writes through the member's session (so RLS
 * enforces is_business_editor as well) and expires the business's cached public catalog.
 */

const businessId = z.string().uuid()
const rowId = z.string().uuid()

async function access(id: string) {
  const ctx = await requireBusinessAccess(id, 'catalog:write')
  return { ...ctx, supabase: await createClient() }
}

/** Throws not_found when an update or delete touched no row (wrong business, or RLS said no). */
function touched(result: { error: { message: string } | null; count: number | null }, what: string) {
  if (result.error) throw new Error(`${what}: ${result.error.message}`)
  if (!result.count) throw new ActionError('not_found')
}

type Db = Awaited<ReturnType<typeof createClient>>

/** The sort value that puts a new row last: among categories, or among one category's items. */
async function nextSort(supabase: Db, table: 'catalog_categories' | 'catalog_items', bizId: string, categoryId?: string | null): Promise<number> {
  let data: { sort: number }[] | null
  if (table === 'catalog_categories') {
    ;({ data } = await supabase.from(table).select('sort').eq('business_id', bizId).order('sort', { ascending: false }).limit(1))
  } else {
    const query = supabase.from(table).select('sort').eq('business_id', bizId).order('sort', { ascending: false }).limit(1)
    ;({ data } = await (categoryId ? query.eq('category_id', categoryId) : query.is('category_id', null)))
  }
  return (data?.[0]?.sort ?? -1) + 1
}

// ── Categories ──────────────────────────────────────────────────────────────────────────────────

const createCategorySchema = z.object({ businessId, category: categoryInputSchema })

export async function createCategory(input: unknown) {
  return runAction(async () => {
    const { businessId: id, category } = parseInput(createCategorySchema, input)
    const { supabase } = await access(id)
    const row = check(
      await supabase
        .from('catalog_categories')
        .insert({ business_id: id, name: category.name, description: category.description, is_active: category.isActive, sort: await nextSort(supabase, 'catalog_categories', id) })
        .select('id')
        .single(),
      'create category',
    )
    expireBusiness(id)
    return { id: row.id }
  })
}

const updateCategorySchema = z.object({ businessId, categoryId: rowId, category: categoryInputSchema })

export async function updateCategory(input: unknown) {
  return runAction(async () => {
    const { businessId: id, categoryId, category } = parseInput(updateCategorySchema, input)
    const { supabase } = await access(id)
    touched(
      await supabase
        .from('catalog_categories')
        .update({ name: category.name, description: category.description, is_active: category.isActive }, { count: 'exact' })
        .eq('id', categoryId)
        .eq('business_id', id),
      'update category',
    )
    expireBusiness(id)
    return null
  })
}

const deleteCategorySchema = z.object({ businessId, categoryId: rowId })

/** Deletes a category. Its items are kept and become uncategorized (FK on delete set null). */
export async function deleteCategory(input: unknown) {
  return runAction(async () => {
    const { businessId: id, categoryId } = parseInput(deleteCategorySchema, input)
    const { supabase } = await access(id)
    touched(await supabase.from('catalog_categories').delete({ count: 'exact' }).eq('id', categoryId).eq('business_id', id), 'delete category')
    expireBusiness(id)
    return null
  })
}

const reorderSchema = z.object({ businessId, ids: z.array(rowId).min(1).max(500) })

export async function reorderCategories(input: unknown) {
  return runAction(async () => {
    const { businessId: id, ids } = parseInput(reorderSchema, input)
    const { supabase } = await access(id)
    const { error } = await supabase.rpc('reorder_catalog_categories', { p_business_id: id, p_ids: ids })
    if (error) throw new Error(`reorder categories: ${error.message}`)
    expireBusiness(id)
    return null
  })
}

// ── Items ───────────────────────────────────────────────────────────────────────────────────────

export async function reorderItems(input: unknown) {
  return runAction(async () => {
    const { businessId: id, ids } = parseInput(reorderSchema, input)
    const { supabase } = await access(id)
    const { error } = await supabase.rpc('reorder_catalog_items', { p_business_id: id, p_ids: ids })
    if (error) throw new Error(`reorder items: ${error.message}`)
    expireBusiness(id)
    return null
  })
}

const saveItemSchema = z.object({ businessId, itemId: rowId.nullable(), item: itemInputSchema })

/**
 * Creates (itemId null) or updates an item. The slug is set once, from the name, so links to the
 * item keep working after a rename. Appointment items are offered by the chosen staff, or by
 * every active staff member when none is chosen (a solo business never sees the choice).
 */
export async function saveItem(input: unknown) {
  return runAction(async () => {
    const { businessId: id, itemId, item } = parseInput(saveItemSchema, input)
    const { supabase, business } = await access(id)

    for (const photo of item.photos) {
      if (!photo.path.startsWith(`${id}/`)) throw new ActionError('invalid', 'Photos must be uploaded to this business', { photos: ['invalid'] })
    }
    if (item.categoryId) {
      check(await supabase.from('catalog_categories').select('id').eq('id', item.categoryId).eq('business_id', id).maybeSingle(), 'category')
    }

    const values = itemInputToRow(item, business.vertical)
    let savedId: string
    let slug: string
    if (itemId) {
      const current = check(await supabase.from('catalog_items').select('category_id, slug').eq('id', itemId).eq('business_id', id).maybeSingle(), 'item')
      const sort = current.category_id === item.categoryId ? undefined : await nextSort(supabase, 'catalog_items', id, item.categoryId)
      touched(
        await supabase.from('catalog_items').update({ ...values, ...(sort === undefined ? {} : { sort }) }, { count: 'exact' }).eq('id', itemId).eq('business_id', id),
        'update item',
      )
      savedId = itemId
      slug = current.slug
    } else {
      const { data: slugs } = await supabase.from('catalog_items').select('slug').eq('business_id', id)
      slug = uniqueSlug(item.name, (slugs ?? []).map((s) => s.slug))
      const created = check(
        await supabase
          .from('catalog_items')
          .insert({ ...values, business_id: id, slug, sort: await nextSort(supabase, 'catalog_items', id, item.categoryId) })
          .select('id')
          .single(),
        'create item',
      )
      savedId = created.id
    }

    if (item.bookingMode === 'appointment') await syncStaff(supabase, id, savedId, item.staffIds)
    expireBusiness(id)
    return { id: savedId, slug }
  })
}

async function syncStaff(supabase: Db, bizId: string, itemId: string, requested: string[]) {
  const { data: staff, error } = await supabase.from('staff').select('id, is_active').eq('business_id', bizId)
  if (error) throw new Error(`staff: ${error.message}`)
  const known = new Set((staff ?? []).map((s) => s.id))
  if (requested.some((s) => !known.has(s))) throw new ActionError('invalid', 'Unknown staff member', { staffIds: ['invalid'] })
  const wanted = new Set(requested.length ? requested : (staff ?? []).filter((s) => s.is_active).map((s) => s.id))

  const { data: current } = await supabase.from('staff_services').select('staff_id').eq('item_id', itemId)
  const have = new Set((current ?? []).map((c) => c.staff_id))
  const remove = [...have].filter((s) => !wanted.has(s))
  const add = [...wanted].filter((s) => !have.has(s))
  // Existing rows keep their per-staff price and duration overrides
  if (remove.length) {
    const { error: e } = await supabase.from('staff_services').delete().eq('item_id', itemId).in('staff_id', remove)
    if (e) throw new Error(`staff services: ${e.message}`)
  }
  if (add.length) {
    const { error: e } = await supabase.from('staff_services').insert(add.map((staff_id) => ({ staff_id, item_id: itemId, business_id: bizId })))
    if (e) throw new Error(`staff services: ${e.message}`)
  }
}

const itemRefSchema = z.object({ businessId, itemId: rowId })
const duplicateSchema = itemRefSchema.extend({ copySuffix: z.string().trim().max(20).default('(copy)') })

/** Copies an item (with its staff) right after the original, unlisted until the owner reviews it. */
export async function duplicateItem(input: unknown) {
  return runAction(async () => {
    const { businessId: id, itemId, copySuffix } = parseInput(duplicateSchema, input)
    const { supabase } = await access(id)
    const row = check(await supabase.from('catalog_items').select(ITEM_COLUMNS).eq('id', itemId).eq('business_id', id).maybeSingle(), 'item')
    const original = toCatalogItem(row)
    const { data: slugs } = await supabase.from('catalog_items').select('slug').eq('business_id', id)

    const created = check(
      await supabase
        .from('catalog_items')
        .insert({
          ...row,
          id: undefined,
          name: `${original.name} ${copySuffix}`.trim().slice(0, 200),
          slug: uniqueSlug(original.name, (slugs ?? []).map((s) => s.slug)),
          is_visible: false,
          featured: false,
          archived_at: null,
        })
        .select('id')
        .single(),
      'duplicate item',
    )
    const { data: staff } = await supabase.from('staff_services').select('staff_id, price_cents, duration_min').eq('item_id', itemId)
    if (staff?.length) {
      const { error } = await supabase.from('staff_services').insert(staff.map((s) => ({ ...s, item_id: created.id, business_id: id })))
      if (error) throw new Error(`duplicate staff: ${error.message}`)
    }

    // Place the copy directly under the original
    let siblings = supabase.from('catalog_items').select('id').eq('business_id', id).is('archived_at', null).order('sort').order('name')
    siblings = original.categoryId ? siblings.eq('category_id', original.categoryId) : siblings.is('category_id', null)
    const ordered = ((await siblings).data ?? []).map((s) => s.id).filter((s) => s !== created.id)
    ordered.splice(ordered.indexOf(itemId) + 1, 0, created.id)
    await supabase.rpc('reorder_catalog_items', { p_business_id: id, p_ids: ordered })
    expireBusiness(id)
    return { id: created.id }
  })
}

const flagsSchema = z.object({
  businessId,
  itemId: rowId,
  flags: z.object({ isActive: z.boolean(), isVisible: z.boolean(), featured: z.boolean() }).partial(),
})

/** Quick toggles from the list: available, listed, featured. */
export async function setItemFlags(input: unknown) {
  return runAction(async () => {
    const { businessId: id, itemId, flags } = parseInput(flagsSchema, input)
    const { supabase } = await access(id)
    touched(
      await supabase
        .from('catalog_items')
        .update({ is_active: flags.isActive, is_visible: flags.isVisible, featured: flags.featured }, { count: 'exact' })
        .eq('id', itemId)
        .eq('business_id', id),
      'item flags',
    )
    expireBusiness(id)
    return null
  })
}

const archiveSchema = z.object({ businessId, itemId: rowId, archived: z.boolean() })

/** Archive (hide everywhere, keep the row) or restore an item. */
export async function setItemArchived(input: unknown) {
  return runAction(async () => {
    const { businessId: id, itemId, archived } = parseInput(archiveSchema, input)
    const { supabase } = await access(id)
    const values = archived ? { archived_at: new Date().toISOString(), featured: false } : { archived_at: null }
    touched(await supabase.from('catalog_items').update(values, { count: 'exact' }).eq('id', itemId).eq('business_id', id), 'archive item')
    expireBusiness(id)
    return null
  })
}

/** Deletes an archived item for good. Bookings keep their frozen snapshot (item_id goes null). */
export async function deleteItem(input: unknown) {
  return runAction(async () => {
    const { businessId: id, itemId } = parseInput(itemRefSchema, input)
    const { supabase } = await access(id)
    touched(
      await supabase.from('catalog_items').delete({ count: 'exact' }).eq('id', itemId).eq('business_id', id).not('archived_at', 'is', null),
      'delete item',
    )
    expireBusiness(id)
    return null
  })
}

// ── Option group templates ──────────────────────────────────────────────────────────────────────

const saveTemplateSchema = z.object({ businessId, templateId: rowId.nullable(), definition: optionGroupSchema })

/** Creates or updates a reusable option group. Items hold copies, so edits don't ripple into them. */
export async function saveTemplate(input: unknown) {
  return runAction(async () => {
    const { businessId: id, templateId, definition } = parseInput(saveTemplateSchema, input)
    const { supabase } = await access(id)
    const stored: OptionGroup = { ...definition, id: definition.id || newId('g') }
    if (templateId) {
      touched(
        await supabase.from('option_group_templates').update({ definition: stored }, { count: 'exact' }).eq('id', templateId).eq('business_id', id),
        'update template',
      )
      return { id: templateId }
    }
    const { data: last } = await supabase.from('option_group_templates').select('sort').eq('business_id', id).order('sort', { ascending: false }).limit(1)
    const created = check(
      await supabase
        .from('option_group_templates')
        .insert({ business_id: id, definition: stored, sort: (last?.[0]?.sort ?? -1) + 1 })
        .select('id')
        .single(),
      'create template',
    )
    return { id: created.id }
  })
}

const templateRefSchema = z.object({ businessId, templateId: rowId })

export async function deleteTemplate(input: unknown) {
  return runAction(async () => {
    const { businessId: id, templateId } = parseInput(templateRefSchema, input)
    const { supabase } = await access(id)
    touched(await supabase.from('option_group_templates').delete({ count: 'exact' }).eq('id', templateId).eq('business_id', id), 'delete template')
    return null
  })
}
