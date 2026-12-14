/**
 * Staff (the people customers book with) as the dashboard edits them. Pure, so the rules are unit
 * tested (model.test.ts). Hours reuse the business-hours model (src/lib/hours/model.ts); an empty
 * week means "works the business's opening hours".
 */
import { z } from 'zod'

export const STAFF_LIMITS = { name: 100, bio: 600 } as const

/** Calendar colors offered for new staff, in order (each new person takes the next unused one) */
export const STAFF_COLORS = ['#e11d48', '#2563eb', '#16a34a', '#d97706', '#7c3aed', '#0891b2', '#db2777', '#4d7c0f'] as const

export function nextStaffColor(used: string[]): string {
  const taken = new Set(used.map((c) => c.toLowerCase()))
  return STAFF_COLORS.find((c) => !taken.has(c)) ?? STAFF_COLORS[used.length % STAFF_COLORS.length]
}

export const staffProfileSchema = z.object({
  name: z.string().trim().min(1).max(STAFF_LIMITS.name),
  bio: z
    .string()
    .trim()
    .max(STAFF_LIMITS.bio)
    .nullish()
    .transform((v) => v || null),
  photo: z.string().max(500).nullable().default(null),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  isActive: z.boolean(),
})
export type StaffProfile = z.infer<typeof staffProfileSchema>

export interface StaffMember extends StaffProfile {
  id: string
  sort: number
  memberId: string | null
}

/**
 * The plan's staff limit (`entitlements.staffCount`, null = unlimited) counts active staff.
 * `activeNow` is how many are active before the change; `becomingActive` is true when the change
 * adds one (a new person, or reactivating someone).
 */
export function staffLimitReached(activeNow: number, limit: number | null, becomingActive: boolean): boolean {
  return becomingActive && limit !== null && activeNow >= limit
}

/** Turning off the last active person would leave nobody to book with. */
export function wouldLeaveNobody(staff: Pick<StaffMember, 'id' | 'isActive'>[], id: string, isActive: boolean): boolean {
  if (isActive) return false
  return !staff.some((s) => s.id !== id && s.isActive)
}
