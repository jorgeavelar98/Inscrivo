/**
 * Pickup windows as the dashboard edits them (food preorders). Pure and tested (model.test.ts).
 *
 * A window repeats every week on one weekday, with an optional capacity in orders. Windows that
 * orders already point at are never deleted: removing one in the editor deactivates it, so those
 * orders keep their pickup time and capacity count. One-off dates off use the business's closures.
 */
import { z } from 'zod'
import { wallTimeToMinutes } from '@/lib/time'

export const MAX_WINDOWS = 42
export const MAX_CAPACITY = 1000
export const MAX_LEAD_TIME_MIN = 60 * 24 * 30
export const MAX_HORIZON_DAYS = 365

export interface PickupWindowDraft {
  /** null for a window not saved yet */
  id: string | null
  weekday: number
  /** 'HH:mm' */
  start: string
  end: string
  /** Orders per pickup; null = unlimited */
  capacity: number | null
}

export interface StoredWindow extends PickupWindowDraft {
  id: string
  isActive: boolean
}

const wallTime = /^([01]\d|2[0-3]):[0-5]\d$/

export const windowDraftSchema = z.object({
  id: z.string().uuid().nullable(),
  weekday: z.number().int().min(0).max(6),
  start: z.string().regex(wallTime),
  end: z.string().regex(wallTime),
  capacity: z.number().int().min(1).max(MAX_CAPACITY).nullable(),
})

export const windowsSchema = z
  .array(windowDraftSchema)
  .max(MAX_WINDOWS)
  .superRefine((windows, ctx) => {
    for (const [index, issue] of windowIssues(windows)) ctx.addIssue({ code: 'custom', message: issue, path: [index] })
    const ids = windows.flatMap((w) => (w.id ? [w.id] : []))
    if (new Set(ids).size !== ids.length) ctx.addIssue({ code: 'custom', message: 'duplicate' })
  })

export type WindowIssue = 'format' | 'order' | 'overlap'

/** Problems by window index: bad times, an end not after its start, or overlapping a window that day. */
export function windowIssues(windows: Pick<PickupWindowDraft, 'weekday' | 'start' | 'end'>[]): Map<number, WindowIssue> {
  const issues = new Map<number, WindowIssue>()
  windows.forEach((w, i) => {
    if (!wallTime.test(w.start) || !wallTime.test(w.end)) issues.set(i, 'format')
    else if (wallTimeToMinutes(w.end) <= wallTimeToMinutes(w.start)) issues.set(i, 'order')
  })
  // Only windows with valid times can overlap; both windows of a clash are flagged
  const invalid = new Set(issues.keys())
  windows.forEach((a, i) => {
    if (invalid.has(i)) return
    windows.forEach((b, j) => {
      if (i === j || invalid.has(j) || a.weekday !== b.weekday) return
      if (a.start < b.end && b.start < a.end) issues.set(i, 'overlap')
    })
  })
  return issues
}

/** Windows in the order owners read a week (Monday first), then by start time. */
export function sortWindows<T extends Pick<PickupWindowDraft, 'weekday' | 'start'>>(windows: T[]): T[] {
  return [...windows].sort((a, b) => ((a.weekday + 6) % 7) - ((b.weekday + 6) % 7) || a.start.localeCompare(b.start))
}

export interface WindowSavePlan {
  insert: Omit<PickupWindowDraft, 'id'>[]
  update: (PickupWindowDraft & { id: string })[]
  /** Removed windows no order points at */
  remove: string[]
  /** Removed windows that orders still point at: kept, but no longer offered */
  deactivate: string[]
}

/**
 * Turns the editor's list into writes. Every active stored window missing from the list is
 * removed (or deactivated when orders use it); a listed id the business doesn't have is refused.
 * Saving a deactivated window's id brings it back.
 */
export function planWindowSave(stored: StoredWindow[], drafts: PickupWindowDraft[], referenced: Set<string>): WindowSavePlan | { error: 'unknown_window' } {
  const byId = new Map(stored.map((w) => [w.id, w]))
  if (drafts.some((d) => d.id && !byId.has(d.id))) return { error: 'unknown_window' }
  const kept = new Set(drafts.flatMap((d) => (d.id ? [d.id] : [])))
  const plan: WindowSavePlan = { insert: [], update: [], remove: [], deactivate: [] }
  for (const d of drafts) {
    if (!d.id) {
      plan.insert.push({ weekday: d.weekday, start: d.start, end: d.end, capacity: d.capacity })
      continue
    }
    const s = byId.get(d.id)!
    const same = s.isActive && s.weekday === d.weekday && s.start === d.start && s.end === d.end && s.capacity === d.capacity
    if (!same) plan.update.push({ ...d, id: d.id })
  }
  for (const s of stored) {
    if (kept.has(s.id)) continue
    if (referenced.has(s.id)) {
      if (s.isActive) plan.deactivate.push(s.id)
    } else plan.remove.push(s.id)
  }
  return plan
}

/** 'HH:mm:ss' from Postgres to the editor's 'HH:mm'. */
export function toWallTime(value: string): string {
  return value.slice(0, 5)
}

export const pickupRulesSchema = z.object({
  preorderLeadTimeMin: z.number().int().min(0).max(MAX_LEAD_TIME_MIN),
  preorderMaxDaysAhead: z.number().int().min(1).max(MAX_HORIZON_DAYS),
})
export type PickupRules = z.infer<typeof pickupRulesSchema>

/** A lead time shown as days when it is whole days, else hours (Preordy's two units). */
export function leadTimeParts(minutes: number): { value: number; unit: 'hours' | 'days' } {
  if (minutes > 0 && minutes % (24 * 60) === 0) return { value: minutes / (24 * 60), unit: 'days' }
  return { value: Math.round((minutes / 60) * 100) / 100, unit: 'hours' }
}

export function leadTimeMinutes(value: number, unit: 'hours' | 'days'): number {
  return Math.round(value * (unit === 'days' ? 24 * 60 : 60))
}
