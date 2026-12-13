import type { Metadata } from 'next'
import { I18nProvider } from '@/lib/i18n/provider'
import { translations } from '@/lib/translations'
import { PLATFORM, marketingUrl } from '@/lib/brand'

/*
 * SEO metadata. The marketing page is a single, client-toggled bilingual page, so the
 * server-rendered <title>/<meta> are English (the title follows the visitor's language once the
 * page loads; see lib/i18n/provider.tsx).
 * TODO: add a real /public/og-image.png (1200x630) for richer link previews.
 */
const en = translations.en

export const metadata: Metadata = {
  metadataBase: new URL(marketingUrl()),
  title: { default: en.meta.title, template: `%s | ${PLATFORM.name}` },
  description: en.meta.description,
  keywords: ['restaurant website', 'online booking', 'nail salon booking', 'sitio web para restaurante', 'reservas en línea'],
  openGraph: {
    title: en.meta.title,
    description: en.meta.description,
    type: 'website',
    siteName: PLATFORM.name,
    locale: 'en_US',
    alternateLocale: ['es_ES'],
    images: [{ url: '/og-image.png', width: 1200, height: 630, alt: en.meta.ogImageAlt }],
  },
  twitter: { card: 'summary_large_image', title: en.meta.title, description: en.meta.description },
}

export default function MarketingLayout({ children }: { children: React.ReactNode }) {
  return <I18nProvider syncDocumentTitle>{children}</I18nProvider>
}
