import { describe, expect, it } from 'vitest'
import { STAFF_COLORS, nextStaffColor, staffLimitReached, staffProfileSchema, wouldLeaveNobody } from './model'

describe('staff model', () => {
  it('gives each new person the next unused color', () => {
    expect(nextStaffColor([])).toBe(STAFF_COLORS[0])
    expect(nextStaffColor(['#E11D48'])).toBe(STAFF_COLORS[1])
    expect(nextStaffColor([...STAFF_COLORS])).toBe(STAFF_COLORS[0])
  })

  it('enforces the plan staff limit only when someone becomes active', () => {
    expect(staffLimitReached(3, 3, true)).toBe(true)
    expect(staffLimitReached(2, 3, true)).toBe(false)
    expect(staffLimitReached(5, 3, false)).toBe(false)
    expect(staffLimitReached(50, null, true)).toBe(false)
  })

  it('never turns off the last active person', () => {
    const staff = [{ id: 'a', isActive: true }, { id: 'b', isActive: false }]
    expect(wouldLeaveNobody(staff, 'a', false)).toBe(true)
    expect(wouldLeaveNobody(staff, 'b', false)).toBe(false)
    expect(wouldLeaveNobody(staff, 'a', true)).toBe(false)
    expect(wouldLeaveNobody([...staff, { id: 'c', isActive: true }], 'a', false)).toBe(false)
  })

  it('trims the profile and stores an empty bio as null', () => {
    const p = staffProfileSchema.parse({ name: '  Ana ', bio: '  ', photo: null, color: '#2563eb', isActive: true })
    expect(p).toEqual({ name: 'Ana', bio: null, photo: null, color: '#2563eb', isActive: true })
    expect(staffProfileSchema.safeParse({ name: '', bio: null, photo: null, color: '#2563eb', isActive: true }).success).toBe(false)
    expect(staffProfileSchema.safeParse({ name: 'A', bio: null, photo: null, color: 'red', isActive: true }).success).toBe(false)
  })
})
