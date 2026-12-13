import { describe, expect, it } from 'vitest'
import { safeNextPath } from './routing'

describe('safeNextPath', () => {
  it('keeps same-site paths', () => {
    expect(safeNextPath('/')).toBe('/')
    expect(safeNextPath('/test-nails/catalog?tab=items')).toBe('/test-nails/catalog?tab=items')
  })

  it('rejects anything that could leave the site', () => {
    for (const next of ['https://evil.example', '//evil.example', '/\\evil.example', 'evil', '', undefined, ['/a']]) {
      expect(safeNextPath(next)).toBe('/')
    }
  })
})
