import { describe, expect, it } from 'vitest'
import type { CustomField } from '@/lib/catalog/schema'
import { answerFiles, checkAnswers, fieldProblem, isIntakeFile, isIntakePath } from './intake'

const BIZ = '22222222-2222-4222-8222-222222222222'
const field = (overrides: Partial<CustomField>): CustomField => ({ id: 'f', label: 'Q', type: 'text', required: false, placeholder: null, helpText: null, maxLength: null, maxFiles: 1, ...overrides })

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

  it('takes several files up to the question’s limit and snapshots them as a list', () => {
    const f = [field({ type: 'file_upload', maxFiles: 2 })]
    const a = `${BIZ}/intake/a.jpg`
    const b = `${BIZ}/intake/b.png`
    expect(checkAnswers(f, [{ fieldId: 'f', files: [a, b] }], BIZ)).toEqual({
      problems: {},
      snapshot: [{ fieldId: 'f', label: 'Q', type: 'file_upload', value: '', files: [a, b] }],
    })
    expect(checkAnswers(f, [{ fieldId: 'f', files: [a, b, `${BIZ}/intake/c.png`] }], BIZ).problems).toEqual({ f: 'too_many_files' })
    // One bad path refuses the answer
    expect(checkAnswers(f, [{ fieldId: 'f', files: [a, 'other/intake/x.png'] }], BIZ).problems).toEqual({ f: 'file' })
    expect(checkAnswers([field({ type: 'file_upload', required: true })], [{ fieldId: 'f', files: [] }], BIZ).problems).toEqual({ f: 'required' })
  })

  it('lets the browser count picked files before they are uploaded', () => {
    const f = [field({ type: 'file_upload', maxFiles: 1, required: true })]
    expect(checkAnswers(f, [{ fieldId: 'f', files: ['local-1'] }], BIZ, () => true).problems).toEqual({})
    expect(checkAnswers(f, [{ fieldId: 'f', files: ['local-1', 'local-2'] }], BIZ, () => true).problems).toEqual({ f: 'too_many_files' })
    expect(fieldProblem(f[0], undefined, () => true)).toBe('required')
  })
})

describe('answerFiles', () => {
  it('reads file lists and imported single-path answers', () => {
    expect(answerFiles({ type: 'file_upload', value: '', files: ['x/intake/a.jpg', 'x/intake/b.jpg'] })).toEqual(['x/intake/a.jpg', 'x/intake/b.jpg'])
    expect(answerFiles({ type: 'file_upload', value: 'legacy/inspo.png' })).toEqual(['legacy/inspo.png'])
    expect(answerFiles({ type: 'file_upload', value: '' })).toEqual([])
    expect(answerFiles({ type: 'textarea', value: 'Unicorn' })).toEqual([])
  })
})

describe('isIntakeFile', () => {
  it('accepts photos and PDFs up to 10 MB', () => {
    expect(isIntakeFile({ type: 'image/jpeg', size: 1000 })).toBe(true)
    expect(isIntakeFile({ type: 'application/pdf', size: 10 * 1024 * 1024 })).toBe(true)
    expect(isIntakeFile({ type: 'image/gif', size: 1000 })).toBe(false)
    expect(isIntakeFile({ type: 'image/png', size: 10 * 1024 * 1024 + 1 })).toBe(false)
    expect(isIntakeFile({ type: 'image/png', size: 0 })).toBe(false)
  })
})
