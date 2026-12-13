import { requireUser } from '@/lib/auth/session'
import { getLocale } from '@/lib/i18n/server'
import { getMemberships } from '@/lib/auth/access'
import { Wordmark } from '@/components/ui/Wordmark'
import { LanguageSwitch } from '@/components/dashboard/LanguageSwitch'
import { OnboardingWizard } from './OnboardingWizard'

export const metadata = { title: 'Get started' }

export default async function OnboardingPage() {
  const user = await requireUser('/onboarding')
  const [locale, memberships] = await Promise.all([getLocale(), getMemberships(user.id)])
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col px-4 py-8 sm:py-12">
      <div className="mb-8 flex items-center justify-between">
        <Wordmark className="text-2xl" />
        <LanguageSwitch />
      </div>
      <OnboardingWizard locale={locale} hasBusinesses={memberships.length > 0} />
    </main>
  )
}
