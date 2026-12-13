'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { sendSignInEmail, signInWithGoogle, verifySignInCode } from '@/lib/auth/actions'
import { useMessages } from '@/lib/i18n/provider'
import { fmt } from '@/lib/i18n/locale'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Field'
import { FormField } from '@/components/ui/Form'
import { Alert } from '@/components/ui/Alert'
import { GoogleIcon } from '@/components/ui/GoogleIcon'

/**
 * Email-code sign-in (plus Google when enabled), used by the dashboard login and the operator
 * login at /ops/login. Needs an I18nProvider above it. After verifying, it goes to `next`.
 */
export function SignInForm({ next, googleEnabled, initialEmail = '', className = 'mt-6' }: {
  next: string
  googleEnabled: boolean
  /** Prefills the email, e.g. the invited address on an invite link */
  initialEmail?: string
  className?: string
}) {
  const m = useMessages()
  const router = useRouter()
  const [email, setEmail] = useState(initialEmail)
  const [code, setCode] = useState('')
  const [sent, setSent] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()

  return (
    <div className={`flex flex-col gap-4 ${className}`}>
      {googleEnabled && !sent && (
        <>
          <form action={signInWithGoogle.bind(null, next)}>
            <Button type="submit" variant="secondary" size="lg" className="w-full">
              <GoogleIcon className="h-5 w-5" />
              {m.auth.google}
            </Button>
          </form>
          <div className="flex items-center gap-3 text-xs uppercase tracking-wider text-muted">
            <span className="h-px flex-1 bg-border" />
            {m.common.or}
            <span className="h-px flex-1 bg-border" />
          </div>
        </>
      )}

      {error && <Alert tone="danger">{error}</Alert>}

      {!sent ? (
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault()
            setError(null)
            start(async () => {
              const result = await sendSignInEmail({ email, next })
              if (result.ok) setSent(true)
              else setError(m.errors[result.error])
            })
          }}
        >
          <FormField label={m.auth.emailLabel}>
            {(p) => (
              <Input {...p} type="email" autoComplete="email" required placeholder={m.auth.emailPlaceholder} value={email} onChange={(e) => setEmail(e.target.value)} />
            )}
          </FormField>
          <Button type="submit" variant="dark" size="lg" disabled={pending}>
            {pending ? m.common.loading : m.auth.sendLink}
          </Button>
        </form>
      ) : (
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault()
            setError(null)
            start(async () => {
              const result = await verifySignInCode({ email, token: code, next })
              if (result.ok) router.replace(result.data.next)
              else setError(m.errors[result.error])
            })
          }}
        >
          <div>
            <p className="font-semibold text-primary">{m.auth.checkEmail}</p>
            <p className="mt-1 text-sm text-muted">{fmt(m.auth.checkEmailBody, { email })}</p>
          </div>
          <FormField label={m.auth.codeLabel}>
            {(p) => (
              <Input
                {...p}
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="\d{6}"
                maxLength={6}
                required
                className="text-center font-mono text-lg tracking-[0.5em]"
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
              />
            )}
          </FormField>
          <Button type="submit" variant="dark" size="lg" disabled={pending || code.length !== 6}>
            {pending ? m.common.loading : m.auth.verify}
          </Button>
          <Button variant="subtle" onClick={() => { setSent(false); setCode('') }}>
            {m.auth.useDifferentEmail}
          </Button>
        </form>
      )}
    </div>
  )
}
