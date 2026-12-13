import { describe, expect, it } from 'vitest'
import { contrastRatio } from './css'
import { CHROME_ACCENT_CONTRAST, CHROME_TEXT_CONTRAST, dashboardChrome, dashboardChromeVars, darkenForWhiteText } from './chrome'
import { THEME_PRESETS, brandFromPreset, type Brand } from './schema'

const palette = { secondary: '#22c55e', background: '#ffffff', surface: '#f8fafc', text: '#0f172a', muted: '#64748b', border: '#e2e8f0' }
const brand = (primary: string, extra: Partial<Brand['palette']> = {}, mode: Brand['mode'] = 'light') => ({
  mode,
  palette: { ...palette, primary, ...extra },
  fonts: { heading: 'Lora', body: 'Inter' },
})

function expectReadable(c: ReturnType<typeof dashboardChrome>) {
  expect(contrastRatio(c.bg, c.fg)).toBeGreaterThanOrEqual(CHROME_TEXT_CONTRAST)
  expect(contrastRatio(c.accent, c.bg)).toBeGreaterThanOrEqual(CHROME_ACCENT_CONTRAST)
  expect(contrastRatio(c.accent, c.accentFg)).toBeGreaterThanOrEqual(4.5)
}

describe('darkenForWhiteText', () => {
  it('keeps a color that is already dark enough', () => {
    expect(darkenForWhiteText('#14241C')).toBe('#14241c')
  })

  it('darkens just enough, keeping the hue', () => {
    const out = darkenForWhiteText('#e11d48')
    expect(contrastRatio(out, '#ffffff')).toBeGreaterThanOrEqual(7)
    expect(contrastRatio(out, '#ffffff')).toBeLessThan(7.3)
    // still red: red channel dominates
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(out.slice(i, i + 2), 16))
    expect(r).toBeGreaterThan(g)
    expect(r).toBeGreaterThan(b)
  })

  it('handles white and very light colors', () => {
    expect(contrastRatio(darkenForWhiteText('#ffffff'), '#ffffff')).toBeGreaterThanOrEqual(7)
    expect(contrastRatio(darkenForWhiteText('#fff7a8'), '#ffffff')).toBeGreaterThanOrEqual(7)
  })
})

describe('dashboardChrome', () => {
  it('uses the primary as the accent when it stands out on the darkened sidebar', () => {
    const c = dashboardChrome(brand('#fde047')) // light yellow
    expect(c.accent).toBe('#fde047')
    expect(c.accentFg).toBe('#111111')
    expectReadable(c)
  })

  it('falls back to the secondary when the primary is already dark', () => {
    const c = dashboardChrome(brand('#14241c', { secondary: '#d4a23c' }))
    expect(c.bg).toBe('#14241c')
    expect(c.accent).toBe('#d4a23c')
    expectReadable(c)
  })

  it('falls back to white when neither brand color stands out', () => {
    const c = dashboardChrome(brand('#0b1d3a', { secondary: '#102a52' }))
    expect(c.accent).toBe('#ffffff')
    expect(c.accentFg).toBe('#111111')
    expectReadable(c)
  })

  it('handles a white primary', () => {
    const c = dashboardChrome(brand('#ffffff'))
    expect(c.accent).toBe('#ffffff')
    expectReadable(c)
  })

  it('uses the page background of a dark brand when white text reads well on it', () => {
    const c = dashboardChrome(brand('#818cf8', { background: '#0f172a' }, 'dark'))
    expect(c.bg).toBe('#0f172a')
    expect(c.accent).toBe('#818cf8')
    expectReadable(c)
  })

  it('darkens the primary for a dark brand whose background is not dark enough', () => {
    const c = dashboardChrome(brand('#818cf8', { background: '#6b7280' }, 'dark'))
    expect(c.bg).not.toBe('#6b7280')
    expectReadable(c)
  })

  it('is readable for every preset', () => {
    for (const preset of THEME_PRESETS) expectReadable(dashboardChrome(brandFromPreset(preset)))
  })
})

describe('dashboardChromeVars', () => {
  it('sets the chrome tokens and the brand font', () => {
    const vars = dashboardChromeVars({ ...brand('#e11d48'), fonts: { heading: 'Lora', body: 'Inter', brand: 'Pacifico' } })
    expect(Object.keys(vars).sort()).toEqual(['--chrome-accent', '--chrome-accent-fg', '--chrome-bg', '--chrome-fg', '--chrome-font'])
    expect(vars['--chrome-font']).toMatch(/^'Pacifico'/)
    expect(dashboardChromeVars(brand('#e11d48'))['--chrome-font']).toMatch(/^'Lora'/)
  })
})
