'use client'

import { useRouter } from 'next/navigation'
import { useTranslation } from '@/lib/i18n/provider'
import { locales } from '@/lib/i18n/locale'
import { cx } from '@/components/ui/cx'

/** EN | ES toggle for platform pages. Refreshes server-rendered text through the locale cookie. */
export function LanguageSwitch({ tone = 'dark', onChange }: { tone?: 'dark' | 'light'; onChange?: () => void }) {
  const { locale, setLocale, m } = useTranslation()
  const router = useRouter()
  return (
    <div role="group" aria-label={m.common.language} className={cx('inline-flex rounded-full p-0.5 text-xs font-bold', tone === 'light' ? 'bg-chrome-fg/10' : 'bg-neutral-soft')}>
      {locales.map((code) => (
        <button
          key={code}
          type="button"
          aria-pressed={locale === code}
          onClick={() => {
            setLocale(code)
            onChange?.()
            // Server components read the cookie; re-render them in the new language
            router.refresh()
          }}
          className={cx(
            'rounded-full px-2.5 py-1 uppercase transition-colors',
            locale === code
              ? tone === 'light' ? 'bg-chrome-fg text-chrome' : 'bg-primary text-white'
              : tone === 'light' ? 'text-chrome-fg/70 hover:text-chrome-fg' : 'text-muted hover:text-primary',
          )}
        >
          {code}
        </button>
      ))}
    </div>
  )
}
