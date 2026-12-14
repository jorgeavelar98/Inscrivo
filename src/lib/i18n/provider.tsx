'use client'

/**
 * Lightweight, dependency-free internationalization.
 *
 * One locale store for the whole platform, persisted to localStorage and to a cookie so server
 * components render in the same language (see ./server.ts). Two dictionaries hang off it:
 *   - `t`: marketing copy (src/lib/translations.ts)
 *   - `m`: platform UI copy: dashboard, booking, account (src/lib/i18n/messages/)
 *
 * The locale is read through useSyncExternalStore: during hydration it renders `initialLocale`
 * (what the server used), then resolves the stored or browser preference, with no mismatch.
 */

import { createContext, useCallback, useContext, useEffect, useSyncExternalStore, type ReactNode } from 'react'
import { translations, type Translation } from '@/lib/translations'
import { defaultLocale, isLocale, LOCALE_COOKIE, localeFromLanguage, type Locale } from './locale'
import { messages, type Messages } from './messages'

const listeners = new Set<() => void>()

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  window.addEventListener('storage', listener)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('storage', listener)
  }
}

function getSnapshot(): Locale {
  const stored = window.localStorage.getItem(LOCALE_COOKIE)
  if (isLocale(stored)) return stored
  return localeFromLanguage(window.navigator.language)
}

function writeLocale(next: Locale) {
  window.localStorage.setItem(LOCALE_COOKIE, next)
  document.cookie = `${LOCALE_COOKIE}=${next}; path=/; max-age=31536000; samesite=lax`
  listeners.forEach((listener) => listener())
}

interface I18nContextValue {
  locale: Locale
  setLocale: (locale: Locale) => void
  toggleLocale: () => void
  /** Marketing copy */
  t: Translation
  /** Platform UI copy */
  m: Messages
}

const I18nContext = createContext<I18nContextValue | null>(null)

export function I18nProvider({
  children,
  initialLocale = defaultLocale,
  syncDocumentTitle = false,
}: {
  children: ReactNode
  /** The locale the server rendered with */
  initialLocale?: Locale
  /** Marketing only: keep <title> in sync with the marketing dictionary */
  syncDocumentTitle?: boolean
}) {
  const locale = useSyncExternalStore(subscribe, getSnapshot, () => initialLocale)

  useEffect(() => {
    document.documentElement.lang = locale
    if (syncDocumentTitle) document.title = translations[locale].meta.title
  }, [locale, syncDocumentTitle])

  const setLocale = useCallback((next: Locale) => writeLocale(next), [])
  const toggleLocale = useCallback(() => writeLocale(getSnapshot() === 'en' ? 'es' : 'en'), [])

  return (
    <I18nContext.Provider value={{ locale, setLocale, toggleLocale, t: translations[locale], m: messages[locale] }}>
      {children}
    </I18nContext.Provider>
  )
}

export function useTranslation(): I18nContextValue {
  const context = useContext(I18nContext)
  if (context === null) throw new Error('useTranslation must be used within an I18nProvider')
  return context
}

/** Platform UI strings in client components: const m = useMessages(). */
export function useMessages(): Messages {
  return useTranslation().m
}

/**
 * For shared UI kit pieces that also render outside an I18nProvider (the operator console, which
 * has none): the default locale's strings there.
 */
export function useMessagesOrDefault(): Messages {
  return useContext(I18nContext)?.m ?? messages[defaultLocale]
}
