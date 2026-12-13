/**
 * Turns a Brand into the CSS custom properties the tenant layout sets on its root element.
 * Tailwind reads them through `@theme` in globals.css (--color-brand, --color-site-*, --font-*).
 */
import type { Brand } from './schema'

function channel(hex: string, i: number): number {
  return parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16) / 255
}

/** WCAG relative luminance of a #rrggbb color. */
export function luminance(hex: string): number {
  const [r, g, b] = [0, 1, 2].map((i) => {
    const c = channel(hex, i)
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

/** Black or white, whichever reads better on `background`. */
export function readableOn(background: string): '#ffffff' | '#111111' {
  return contrastRatio(background, '#ffffff') >= contrastRatio(background, '#111111') ? '#ffffff' : '#111111'
}

/** The text color on the brand's main color: the owner's pick, else whichever of black or white reads better. */
export function onPrimaryColor(brand: Pick<Brand, 'palette' | 'onPrimary'>): string {
  if (brand.onPrimary === 'white') return '#ffffff'
  if (brand.onPrimary === 'black') return '#111111'
  return readableOn(brand.palette.primary)
}

const RADII: Record<Brand['buttonStyle'], string> = { rounded: '9999px', soft: '0.75rem', square: '0.25rem' }

export function brandCssVars(brand: Brand): Record<string, string> {
  const { palette, fonts } = brand
  return {
    '--brand': palette.primary,
    '--brand-contrast': onPrimaryColor(brand),
    '--brand-secondary': palette.secondary,
    '--site-bg': palette.background,
    '--site-surface': palette.surface,
    '--site-text': palette.text,
    '--site-muted': palette.muted,
    '--site-border': palette.border,
    '--site-radius': RADII[brand.buttonStyle],
    '--site-font-heading': `'${fonts.heading}', ui-serif, Georgia, serif`,
    '--site-font-body': `'${fonts.body}', ui-sans-serif, system-ui, sans-serif`,
    '--site-font-brand': `'${fonts.brand || fonts.heading}', ui-serif, Georgia, serif`,
    // A React style key (callers pass this object as `style`), so camelCase
    colorScheme: brand.mode,
  }
}

/** One Google Fonts stylesheet URL for the given families. */
export function googleFontsHref(families: string[]): string {
  const query = Array.from(new Set(families.filter(Boolean)))
    .map((f) => `family=${encodeURIComponent(f).replace(/%20/g, '+')}:wght@400;500;600;700`)
    .join('&')
  return `https://fonts.googleapis.com/css2?${query}&display=swap`
}

/** One Google Fonts stylesheet URL for the brand's fonts. */
export function googleFontsUrl(brand: Brand): string {
  return googleFontsHref([brand.fonts.heading, brand.fonts.body, brand.fonts.brand ?? ''])
}
