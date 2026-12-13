import { forbidden, redirect } from 'next/navigation'
import { I18nProvider } from '@/lib/i18n/provider'
import { getLocale } from '@/lib/i18n/server'
import { getOperatorAccess } from '@/lib/operator-auth'
import { opsNextPath } from '@/lib/operator-access'
import { Alert } from '@/components/ui/Alert'
import { SignInForm } from '@/components/dashboard/SignInForm'
import OpsGate from '../_components/OpsGate'

export const metadata = { title: 'Operator sign-in' }

/**
 * Operator sign-in with an email code, on the host that serves /ops: Supabase sessions are cookies
 * per host, so a dashboard session on app.<root> doesn't count here. Who gets in after signing in
 * is decided by OPERATOR_EMAILS (src/lib/operator-auth.ts).
 */
export default async function OperatorLoginPage({ searchParams }: PageProps<'/ops/login'>) {
  const params = await searchParams
  const next = opsNextPath(params.next)
  const access = await getOperatorAccess()
  if (access.status === 'operator') redirect(next)
  // Signed in with an email that isn't on the list: say so, and offer sign-out, instead of the form
  if (access.status === 'forbidden') forbidden()

  return (
    <OpsGate icon="lock" title="Operator sign-in">
      <p className="mt-2 text-sm leading-relaxed text-white/70">We’ll email you a 6-digit code.</p>
      <div className="mt-6 rounded-3xl bg-background p-6 text-left text-foreground shadow-xl shadow-black/20">
        {params.error && (
          <Alert tone="danger" className="mb-4">That sign-in link didn’t work or has expired. Request a new code.</Alert>
        )}
        <I18nProvider initialLocale={await getLocale()}>
          <SignInForm next={next} googleEnabled={false} className="" />
        </I18nProvider>
      </div>
    </OpsGate>
  )
}
