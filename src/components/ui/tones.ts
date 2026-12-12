/**
 * Semantic color tones for statuses, badges and stat icons. The colors themselves are tokens in
 * globals.css (--color-<tone> and --color-<tone>-soft); map a domain value to a Tone (e.g.
 * LEAD_STATUS_TONES in lib/leads.ts) instead of picking colors in components.
 */
export const TONES = ['neutral', 'info', 'success', 'warning', 'danger', 'highlight'] as const
export type Tone = (typeof TONES)[number]

/** Soft background, strong text and a faint ring: badges and status pills. */
export const toneBadgeClasses: Record<Tone, string> = {
  neutral: 'bg-neutral-soft text-neutral ring-neutral/15',
  info: 'bg-info-soft text-info ring-info/15',
  success: 'bg-success-soft text-success ring-success/15',
  warning: 'bg-warning-soft text-warning ring-warning/15',
  danger: 'bg-danger-soft text-danger ring-danger/15',
  highlight: 'bg-highlight-soft text-highlight ring-highlight/20',
}

/** Soft background and strong icon color: icon chips (stat cards, empty states). */
export const toneChipClasses: Record<Tone, string> = {
  neutral: 'bg-neutral-soft text-neutral',
  info: 'bg-info-soft text-info',
  success: 'bg-success-soft text-success',
  warning: 'bg-warning-soft text-warning',
  danger: 'bg-danger-soft text-danger',
  highlight: 'bg-highlight-soft text-highlight',
}

/** A solid dot of the tone's strong color: marks an option in a status menu. */
export const toneDotClasses: Record<Tone, string> = {
  neutral: 'bg-neutral',
  info: 'bg-info',
  success: 'bg-success',
  warning: 'bg-warning',
  danger: 'bg-danger',
  highlight: 'bg-highlight',
}
