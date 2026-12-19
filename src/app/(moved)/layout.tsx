import { I18nProvider } from '@/lib/i18n/provider'

/**
 * Pages for addresses that moved to the platform (preordy.com). Unlike the marketing layout, the
 * page keeps its own tab title, so the provider doesn't sync it to the marketing home's.
 */
export default function MovedLayout({ children }: { children: React.ReactNode }) {
  return <I18nProvider>{children}</I18nProvider>
}
