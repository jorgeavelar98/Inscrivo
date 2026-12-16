import { describe, expect, it } from 'vitest'
import { ESLint } from 'eslint'
import { maybeOne } from './read'

describe('maybeOne', () => {
  it('gives the row, or null only when there is none', async () => {
    expect(await maybeOne(Promise.resolve({ data: { id: 'b1' }, error: null }), 'booking')).toEqual({ id: 'b1' })
    expect(await maybeOne(Promise.resolve({ data: null, error: null }), 'booking')).toBeNull()
  })

  it('throws when the read failed, so it never reads as "no row"', async () => {
    await expect(maybeOne(Promise.resolve({ data: null, error: { message: 'timeout' } }), 'booking for token')).rejects.toThrow('booking for token: timeout')
  })
})

describe('the one-row read rule (eslint.config.mjs)', () => {
  const lint = async (code: string, filePath = 'src/lib/booking/example.ts') => {
    const [result] = await new ESLint().lintText(code, { filePath })
    return result.messages.filter((m) => m.ruleId === 'no-restricted-syntax').length
  }
  const read = (pattern: string, tail = '.maybeSingle()') => `export async function f(db: any) {\n  const ${pattern} = await db.from('bookings').select('id')${tail}\n  return data\n}\n`

  it('flags a one-row read that drops its error, in the money and booking code', async () => {
    expect(await lint(read('{ data }'))).toBe(1)
    expect(await lint(read('{ data }', '.single()'))).toBe(1)
    expect(await lint(read('{ data }', '.maybeSingle().returns<{ id: string }>()'))).toBe(1)
    expect(await lint(read('{ data }'), 'src/lib/payments/example.ts')).toBe(1)
  })

  it('allows one that checks its error, and code outside that scope', async () => {
    expect(await lint(read('{ data, error }'))).toBe(0)
    expect(await lint(read('{ data }'), 'src/lib/catalog/example.ts')).toBe(0)
  })
})
