/**
 * Locale primitives shared by server and client code.
 */
import { defaultLocale, locales, type Locale } from '@/lib/translations'

export { defaultLocale, locales, type Locale }

/** Persisted in both a cookie (so the server renders the right language) and localStorage. */
export const LOCALE_COOKIE = 'inscrivo-locale'

export function isLocale(value: unknown): value is Locale {
  return typeof value === 'string' && (locales as readonly string[]).includes(value)
}

/** Picks a supported locale from an Accept-Language header or navigator.language. */
export function localeFromLanguage(language: string | null | undefined): Locale {
  return language?.toLowerCase().trim().startsWith('es') ? 'es' : defaultLocale
}

/** Fills {placeholders}: fmt('Hi {name}', { name: 'Ana' }). */
export function fmt(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) => (key in vars ? String(vars[key]) : match))
}
