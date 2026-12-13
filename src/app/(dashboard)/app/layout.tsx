import type { Metadata } from 'next'
import { I18nProvider } from '@/lib/i18n/provider'
import { getLocale } from '@/lib/i18n/server'
import { ToastProvider } from '@/components/ui/Toast'
import { PLATFORM } from '@/lib/brand'

export const metadata: Metadata = {
  title: { default: `Dashboard | ${PLATFORM.name}`, template: `%s | ${PLATFORM.name}` },
  robots: { index: false, follow: false },
}

/** Everything served at app.<root>: sign-in, onboarding and each business's dashboard. */
export default async function DashboardRootLayout({ children }: { children: React.ReactNode }) {
  return (
    <I18nProvider initialLocale={await getLocale()}>
      <ToastProvider>
        <div className="flex min-h-full flex-1 flex-col bg-surface">{children}</div>
      </ToastProvider>
    </I18nProvider>
  )
}
