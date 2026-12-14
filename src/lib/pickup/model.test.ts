import { describe, expect, it } from 'vitest'
import { leadTimeMinutes, leadTimeParts, planWindowSave, sortWindows, windowIssues, windowsSchema, type StoredWindow } from './model'

const A = '00000000-0000-4000-8000-00000000000a'
const B = '00000000-0000-4000-8000-00000000000b'
const C = '00000000-0000-4000-8000-00000000000c'
const stored: StoredWindow[] = [
  { id: A, weekday: 3, start: '10:00', end: '12:00', capacity: 2, isActive: true },
  { id: B, weekday: 5, start: '15:00', end: '17:00', capacity: null, isActive: true },
  { id: C, weekday: 6, start: '10:00', end: '12:00', capacity: null, isActive: false },
]

describe('windowIssues', () => {
  it('flags bad times, reversed ranges and overlaps on the same day', () => {
    const issues = windowIssues([
      { weekday: 3, start: '10:00', end: '12:00' },
      { weekday: 3, start: '11:00', end: '13:00' },
      { weekday: 4, start: '11:00', end: '13:00' },
      { weekday: 4, start: '14:00', end: '13:00' },
      { weekday: 5, start: '9:00', end: '13:00' },
      { weekday: 6, start: '12:00', end: '14:00' },
      { weekday: 6, start: '10:00', end: '12:00' },
    ])
    expect([...issues]).toEqual([[3, 'order'], [4, 'format'], [0, 'overlap'], [1, 'overlap']])
  })

  it('the schema refuses issues and duplicate ids', () => {
    expect(windowsSchema.safeParse([{ id: null, weekday: 3, start: '10:00', end: '09:00', capacity: null }]).success).toBe(false)
    expect(windowsSchema.safeParse([{ id: A, weekday: 3, start: '10:00', end: '11:00', capacity: 1 }, { id: A, weekday: 4, start: '10:00', end: '11:00', capacity: 1 }]).success).toBe(false)
    expect(windowsSchema.safeParse([{ id: null, weekday: 3, start: '10:00', end: '11:00', capacity: 0 }]).success).toBe(false)
    expect(windowsSchema.safeParse([{ id: null, weekday: 3, start: '10:00', end: '11:00', capacity: null }]).success).toBe(true)
  })
})

describe('planWindowSave', () => {
  it('inserts new windows, updates changed ones and leaves the rest', () => {
    const plan = planWindowSave(stored, [
      { id: A, weekday: 3, start: '10:00', end: '12:00', capacity: 3 },
      { id: B, weekday: 5, start: '15:00', end: '17:00', capacity: null },
      { id: null, weekday: 4, start: '09:00', end: '10:00', capacity: 5 },
    ], new Set())
    expect(plan).toEqual({
      insert: [{ weekday: 4, start: '09:00', end: '10:00', capacity: 5 }],
      update: [{ id: A, weekday: 3, start: '10:00', end: '12:00', capacity: 3 }],
      remove: [C],
      deactivate: [],
    })
  })

  it('deactivates removed windows that orders use, deletes the others', () => {
    expect(planWindowSave(stored, [], new Set([A]))).toEqual({ insert: [], update: [], remove: [B, C], deactivate: [A] })
    // An inactive window with orders stays as it is
    expect(planWindowSave(stored, [], new Set([C]))).toMatchObject({ remove: [A, B], deactivate: [] })
  })

  it('saving an inactive window brings it back', () => {
    expect(planWindowSave(stored, [{ id: C, weekday: 6, start: '10:00', end: '12:00', capacity: null }], new Set([C]))).toMatchObject({ update: [{ id: C }] })
  })

  it('refuses ids from elsewhere', () => {
    expect(planWindowSave(stored, [{ id: '00000000-0000-4000-8000-0000000000ff', weekday: 1, start: '10:00', end: '11:00', capacity: null }], new Set())).toEqual({ error: 'unknown_window' })
  })
})

describe('helpers', () => {
  it('sorts Monday first, then by time', () => {
    expect(sortWindows([{ weekday: 0, start: '10:00' }, { weekday: 1, start: '12:00' }, { weekday: 1, start: '09:00' }])).toEqual([
      { weekday: 1, start: '09:00' }, { weekday: 1, start: '12:00' }, { weekday: 0, start: '10:00' },
    ])
  })

  it('lead time round-trips through days or hours', () => {
    expect(leadTimeParts(20160)).toEqual({ value: 14, unit: 'days' })
    expect(leadTimeParts(90)).toEqual({ value: 1.5, unit: 'hours' })
    expect(leadTimeParts(0)).toEqual({ value: 0, unit: 'hours' })
    expect(leadTimeMinutes(14, 'days')).toBe(20160)
    expect(leadTimeMinutes(1.5, 'hours')).toBe(90)
  })
})
