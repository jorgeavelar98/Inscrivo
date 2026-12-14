import { describe, expect, it } from 'vitest'
import type { CustomField } from '@/lib/catalog/schema'
import { checkAnswers, isIntakePath } from './intake'

const BIZ = '22222222-2222-4222-8222-222222222222'
const field = (overrides: Partial<CustomField>): CustomField => ({ id: 'f', label: 'Q', type: 'text', required: false, placeholder: null, helpText: null, maxLength: null, ...overrides })

describe('checkAnswers', () => {
  it('requires required answers and skips empty optional ones', () => {
    const fields = [field({ id: 'a', required: true }), field({ id: 'b' })]
    expect(checkAnswers(fields, [{ fieldId: 'b', value: '  ' }], BIZ)).toEqual({ problems: { a: 'required' }, snapshot: [] })
  })

  it('trims, snapshots labels and ignores unknown fields', () => {
    const { problems, snapshot } = checkAnswers([field({ id: 'a', label: 'Theme' })], [{ fieldId: 'a', value: ' Beach ' }, { fieldId: 'zzz', value: 'x' }], BIZ)
    expect(problems).toEqual({})
    expect(snapshot).toEqual([{ fieldId: 'a', label: 'Theme', type: 'text', value: 'Beach' }])
  })

  it('enforces length and the alphanumeric format', () => {
    expect(checkAnswers([field({ maxLength: 3 })], [{ fieldId: 'f', value: 'abcd' }], BIZ).problems).toEqual({ f: 'too_long' })
    expect(checkAnswers([field({ type: 'alphanumeric' })], [{ fieldId: 'f', value: 'ABC-123' }], BIZ).problems).toEqual({ f: 'format' })
    expect(checkAnswers([field({ type: 'alphanumeric' })], [{ fieldId: 'f', value: 'Año 2027' }], BIZ).problems).toEqual({})
  })

  it('accepts only files in the business’s intake folder', () => {
    const f = [field({ type: 'file_upload' })]
    expect(checkAnswers(f, [{ fieldId: 'f', value: `${BIZ}/intake/abc.jpg` }], BIZ).problems).toEqual({})
    expect(checkAnswers(f, [{ fieldId: 'f', value: 'other/intake/abc.jpg' }], BIZ).problems).toEqual({ f: 'file' })
    expect(checkAnswers(f, [{ fieldId: 'f', value: 'https://evil.example/x.jpg' }], BIZ).problems).toEqual({ f: 'file' })
    expect(isIntakePath(BIZ, `${BIZ}/intake/../x.jpg`)).toBe(false)
  })
})
