import { googleSignInEnabled } from '@/lib/platform/settings'
import { redirect } from 'next/navigation'
import { getUser } from '@/lib/auth/session'
import { getMessages } from '@/lib/i18n/server'
import { fmt } from '@/lib/i18n/locale'
import { PLATFORM } from '@/lib/brand'
import { safeNextPath } from '@/lib/routing'
import { Wordmark } from '@/components/ui/Wordmark'
import { Alert } from '@/components/ui/Alert'
import { LanguageSwitch } from '@/components/dashboard/LanguageSwitch'
import { SignInForm } from '@/components/dashboard/SignInForm'

export const metadata = { title: 'Sign in' }

export default async function LoginPage({ searchParams }: PageProps<'/app/login'>) {
  const params = await searchParams
  const next = safeNextPath(params.next)
  if (await getUser()) redirect(next)
  const m = await getMessages()

  return (
    <main className="flex flex-1 items-center justify-center px-4 py-12">
      <div className="w-full max-w-sm">
        <div className="mb-8 flex items-center justify-between">
          <Wordmark className="text-2xl" />
          <LanguageSwitch />
        </div>
        <div className="rounded-3xl border border-border bg-background p-7 shadow-xl shadow-primary/5">
          <h1 className="text-2xl font-extrabold tracking-tight text-primary">{fmt(m.auth.signInTitle, { platform: PLATFORM.name })}</h1>
          <p className="mt-1 text-sm text-muted">{m.auth.signInSubtitle}</p>
          {params.error && (
            <Alert tone="danger" className="mt-5">{m.auth.callbackError}</Alert>
          )}
          <SignInForm next={next} googleEnabled={await googleSignInEnabled()} />
        </div>
        <p className="mt-6 text-center text-xs text-muted">{m.auth.terms}</p>
      </div>
    </main>
  )
}
