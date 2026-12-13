/**
 * The dashboard's chrome (sidebar, mobile bar, business switcher) in the selected business's
 * colors. Content areas keep the platform neutrals; only these four tokens change, and each is
 * picked so text and indicators stay readable whatever the brand (WCAG contrast).
 */
import type { Brand } from './schema'
import { contrastRatio, readableOn } from './css'

export interface ChromeColors {
  /** Sidebar and mobile bar background; white text on it reaches 7:1 */
  bg: string
  fg: string
  /** Active-item indicator and highlights; at least 3:1 against `bg` */
  accent: string
  /** Text on `accent` */
  accentFg: string
}

/** The platform's own chrome (forest + gold), used by /ops and as the CSS defaults. */
export const PLATFORM_CHROME: ChromeColors = { bg: '#14241c', fg: '#ffffff', accent: '#d4a23c', accentFg: '#14241c' }

const WHITE = '#ffffff'
export const CHROME_TEXT_CONTRAST = 7
export const CHROME_ACCENT_CONTRAST = 3

function toHex(channels: number[]): string {
  return `#${channels.map((c) => Math.round(Math.min(255, Math.max(0, c))).toString(16).padStart(2, '0')).join('')}`
}

function scale(hex: string, factor: number): string {
  return toHex([0, 1, 2].map((i) => parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16) * factor))
}

/**
 * `hex` darkened (keeping its hue) just enough for white text to reach `ratio`; unchanged when
 * it already does. Binary search on a brightness factor, so the result stays as close to the
 * brand color as the contrast allows.
 */
export function darkenForWhiteText(hex: string, ratio = CHROME_TEXT_CONTRAST): string {
  const color = hex.toLowerCase()
  if (contrastRatio(color, WHITE) >= ratio) return color
  let lo = 0
  let hi = 1
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2
    if (contrastRatio(scale(color, mid), WHITE) >= ratio) lo = mid
    else hi = mid
  }
  return scale(color, lo)
}

export function dashboardChrome(brand: Pick<Brand, 'mode' | 'palette'>): ChromeColors {
  const { palette } = brand
  // A dark brand already has a dark page color; use it when white text reads well on it
  const bg =
    brand.mode === 'dark' && contrastRatio(palette.background, WHITE) >= CHROME_TEXT_CONTRAST
      ? palette.background.toLowerCase()
      : darkenForWhiteText(palette.primary)
  const accent = [palette.primary, palette.secondary, WHITE]
    .map((c) => c.toLowerCase())
    .find((c) => contrastRatio(c, bg) >= CHROME_ACCENT_CONTRAST) as string
  return { bg, fg: WHITE, accent, accentFg: readableOn(accent) }
}

/** The font the business name is set in (the brand font, else the heading font). */
export function chromeFont(brand: Pick<Brand, 'fonts'>): string {
  return brand.fonts.brand || brand.fonts.heading
}

/** The CSS variables behind `bg-chrome`, `text-chrome-fg`, `bg-chrome-accent`, ... (globals.css). */
export function dashboardChromeVars(brand: Pick<Brand, 'mode' | 'palette' | 'fonts'>): Record<string, string> {
  const c = dashboardChrome(brand)
  return {
    '--chrome-bg': c.bg,
    '--chrome-fg': c.fg,
    '--chrome-accent': c.accent,
    '--chrome-accent-fg': c.accentFg,
    '--chrome-font': `'${chromeFont(brand)}', ui-serif, Georgia, serif`,
  }
}
