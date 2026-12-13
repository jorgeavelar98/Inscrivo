import { describe, expect, it } from 'vitest'
import { THEME_PRESETS, brandFromPreset, parseBrand } from './schema'
import { brandCssVars, onPrimaryColor } from './css'

const ocean = brandFromPreset(THEME_PRESETS.find((p) => p.id === 'ocean-blue')!)

describe('onPrimaryColor', () => {
  it('picks the more readable of black and white by default', () => {
    expect(onPrimaryColor({ ...ocean, palette: { ...ocean.palette, primary: '#1e3a8a' } })).toBe('#ffffff')
    expect(onPrimaryColor({ ...ocean, palette: { ...ocean.palette, primary: '#fde68a' } })).toBe('#111111')
  })

  it("follows the owner's pick, even where the other reads better", () => {
    const light = { ...ocean.palette, primary: '#fde68a' }
    expect(onPrimaryColor({ palette: light, onPrimary: 'white' })).toBe('#ffffff')
    expect(onPrimaryColor({ palette: { ...light, primary: '#1e3a8a' }, onPrimary: 'black' })).toBe('#111111')
  })

  it('sets the --brand-contrast variable', () => {
    expect(brandCssVars({ ...ocean, onPrimary: 'black' })['--brand-contrast']).toBe('#111111')
  })
})

describe('parseBrand', () => {
  it('reads brands saved before the setting existed as Automatic', () => {
    const { onPrimary, ...saved } = ocean
    expect(onPrimary).toBe('auto')
    expect(parseBrand(saved).onPrimary).toBe('auto')
  })
})
