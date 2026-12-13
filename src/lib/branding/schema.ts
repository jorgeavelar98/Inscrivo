/**
 * A business's visual brand (businesses.brand). Applied to its mini-site and booking pages as CSS
 * variables (see ./css.ts), which the Tailwind theme exposes as `bg-brand`, `text-site-muted`, ...
 */
import { z } from 'zod'

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Use a hex color like #1a2b3c')

export const BUTTON_STYLES = ['rounded', 'soft', 'square'] as const
export type ButtonStyle = (typeof BUTTON_STYLES)[number]

/** The text on the main color; `auto` picks black or white, whichever reads better. */
export const ON_PRIMARY = ['auto', 'white', 'black'] as const
export type OnPrimary = (typeof ON_PRIMARY)[number]

export const paletteSchema = z.object({
  primary: hex,
  secondary: hex,
  background: hex,
  surface: hex,
  text: hex,
  muted: hex,
  border: hex,
})
export type Palette = z.infer<typeof paletteSchema>

/** Google Fonts offered in the branding editor. */
export const FONT_OPTIONS = [
  'Inter', 'Poppins', 'Montserrat', 'Lato', 'Open Sans', 'Nunito', 'Raleway', 'Work Sans', 'DM Sans',
  'Playfair Display', 'Lora', 'Merriweather', 'Cormorant Garamond', 'DM Serif Display', 'Libre Baskerville',
  'Pacifico', 'Dancing Script', 'Great Vibes', 'Satisfy', 'Lobster', 'Abril Fatface', 'Bebas Neue', 'Oswald',
] as const

export const brandSchema = z.object({
  presetId: z.string().optional(),
  mode: z.enum(['light', 'dark']).default('light'),
  palette: paletteSchema,
  fonts: z.object({
    heading: z.string().min(1).max(60),
    body: z.string().min(1).max(60),
    /** The business name in the header/hero; defaults to the heading font */
    brand: z.string().max(60).optional(),
  }),
  buttonStyle: z.enum(BUTTON_STYLES).default('rounded'),
  /** Text on the main color: buttons, page title bands, announcements */
  onPrimary: z.enum(ON_PRIMARY).default('auto'),
  /** Paths in the business-media bucket */
  logo: z.string().max(500).nullable().default(null),
  heroImage: z.string().max(500).nullable().default(null),
  showLogoInHero: z.boolean().default(true),
})
export type Brand = z.infer<typeof brandSchema>

export interface ThemePreset {
  id: string
  name: string
  mode: 'light' | 'dark'
  palette: Palette
  fonts: { heading: string; body: string }
}

/** Starting points in the branding editor and onboarding (from Preordy, plus a few for beauty). */
export const THEME_PRESETS: ThemePreset[] = [
  { id: 'classic-light', name: 'Classic', mode: 'light', fonts: { heading: 'Poppins', body: 'Inter' },
    palette: { primary: '#16a34a', secondary: '#22c55e', background: '#ffffff', surface: '#f8fafc', text: '#0f172a', muted: '#64748b', border: '#e2e8f0' } },
  { id: 'warm-blush', name: 'Warm Blush', mode: 'light', fonts: { heading: 'Playfair Display', body: 'Lato' },
    palette: { primary: '#e11d48', secondary: '#f43f5e', background: '#fff7f7', surface: '#fff1f2', text: '#1c1917', muted: '#78716c', border: '#fecdd3' } },
  { id: 'lavender', name: 'Lavender', mode: 'light', fonts: { heading: 'Cormorant Garamond', body: 'Nunito' },
    palette: { primary: '#7c3aed', secondary: '#a78bfa', background: '#fdfcff', surface: '#f5f3ff', text: '#1e1b4b', muted: '#6b7280', border: '#ddd6fe' } },
  { id: 'forest', name: 'Forest', mode: 'light', fonts: { heading: 'Lora', body: 'Work Sans' },
    palette: { primary: '#059669', secondary: '#10b981', background: '#f0fdf4', surface: '#ecfdf5', text: '#052e16', muted: '#4b5563', border: '#bbf7d0' } },
  { id: 'ocean-blue', name: 'Ocean', mode: 'light', fonts: { heading: 'Montserrat', body: 'Open Sans' },
    palette: { primary: '#2563eb', secondary: '#3b82f6', background: '#eff6ff', surface: '#dbeafe', text: '#1e293b', muted: '#64748b', border: '#bfdbfe' } },
  { id: 'bakery', name: 'Bakery', mode: 'light', fonts: { heading: 'Pacifico', body: 'DM Sans' },
    palette: { primary: '#b45309', secondary: '#f59e0b', background: '#fffbf5', surface: '#fef3e2', text: '#292524', muted: '#78716c', border: '#fde3c0' } },
  { id: 'midnight', name: 'Midnight', mode: 'dark', fonts: { heading: 'DM Serif Display', body: 'Inter' },
    palette: { primary: '#818cf8', secondary: '#a78bfa', background: '#0f172a', surface: '#1e293b', text: '#f1f5f9', muted: '#94a3b8', border: '#334155' } },
  { id: 'dark-rose', name: 'Dark Rose', mode: 'dark', fonts: { heading: 'Playfair Display', body: 'Raleway' },
    palette: { primary: '#fb7185', secondary: '#f472b6', background: '#18181b', surface: '#27272a', text: '#fafafa', muted: '#a1a1aa', border: '#3f3f46' } },
]

export function brandFromPreset(preset: ThemePreset): Brand {
  return brandSchema.parse({ presetId: preset.id, mode: preset.mode, palette: preset.palette, fonts: preset.fonts })
}

export const DEFAULT_PRESET_BY_VERTICAL: Record<string, string> = {
  food: 'bakery',
  beauty: 'warm-blush',
  services: 'ocean-blue',
  other: 'classic-light',
}

/** Parses stored JSON, falling back to the vertical's default preset for missing/invalid data. */
export function parseBrand(value: unknown, vertical = 'other'): Brand {
  const parsed = brandSchema.safeParse(value)
  if (parsed.success) return parsed.data
  const preset = THEME_PRESETS.find((p) => p.id === DEFAULT_PRESET_BY_VERTICAL[vertical]) ?? THEME_PRESETS[0]
  const fallback = brandFromPreset(preset)
  // Keep whatever valid pieces were stored (e.g. a logo) on top of the preset
  const partial = brandSchema.partial().safeParse(value)
  return partial.success ? { ...fallback, ...Object.fromEntries(Object.entries(partial.data).filter(([, v]) => v !== undefined)) } : fallback
}
