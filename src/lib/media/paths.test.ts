import { describe, expect, it } from 'vitest'
import { isMediaFolder, isMediaType, isOwnMediaPath, newMediaPath } from './paths'

const biz = '22222222-2222-4222-8222-222222222222'

describe('media paths', () => {
  it('builds paths under the business folder with an extension from the type', () => {
    expect(newMediaPath(biz, 'brand', 'image/png', 'abc')).toBe(`${biz}/brand/abc.png`)
    expect(newMediaPath(biz, 'catalog', 'image/jpeg', 'x')).toBe(`${biz}/catalog/x.jpg`)
    expect(newMediaPath(biz, 'gallery', 'image/webp')).toMatch(new RegExp(`^${biz}/gallery/[0-9a-f-]{36}\\.webp$`))
  })
  it('accepts only known folders and image types', () => {
    expect(isMediaFolder('brand')).toBe(true)
    expect(isMediaFolder('../other')).toBe(false)
    expect(isMediaFolder('toString')).toBe(false)
    expect(isMediaType('image/png')).toBe(true)
    expect(isMediaType('application/pdf')).toBe(false)
  })
  it('recognizes a business’s own paths only', () => {
    expect(isOwnMediaPath(biz, `${biz}/brand/a.png`)).toBe(true)
    expect(isOwnMediaPath(biz, `other/brand/a.png`)).toBe(false)
    expect(isOwnMediaPath(biz, `${biz}/../other/a.png`)).toBe(false)
  })
})
