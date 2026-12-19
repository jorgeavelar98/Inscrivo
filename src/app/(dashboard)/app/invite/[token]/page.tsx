import { googleSignInEnabled } from '@/lib/platform/settings'
import type { Metadata } from 'next'
import { getUser } from '@/lib/auth/session'
import { signOut } from '@/lib/auth/actions'
import { getInvitePreview } from '@/lib/team/data'
import { getMessages } from '@/lib/i18n/server'
import { fmt } from '@/lib/i18n/locale'
import { PLATFORM, marketingUrl } from '@/lib/brand'
import { Alert } from '@/components/ui/Alert'
import { Button, ButtonLink } from '@/components/ui/Button'
import { BusinessMark } from '@/components/dashboard/BusinessMark'
import { LanguageSwitch } from '@/components/dashboard/LanguageSwitch'
import { SignInForm } from '@/components/dashboard/SignInForm'
import { AcceptInviteButton } from './AcceptInviteButton'

// The token is the credential: keep it out of Referer headers and search engines
export const metadata: Metadata = { title: 'Invitation', referrer: 'no-referrer', robots: { index: false, follow: false } }

/**
 * app.<root>/invite/<token>: the link in an invite email. Shows the inviting business (its own
 * logo and name), asks the visitor to sign in with the invited email, then accepts.
 */
export default async function InvitePage({ params }: PageProps<'/app/invite/[token]'>) {
  const { token } = await params
  const [invite, user, m] = await Promise.all([getInvitePreview(token), getUser(), getMessages()])
  const here = `/invite/${token}`
  const t = m.invite

  let body: React.ReactNode
  if (!invite || invite.state === 'revoked' || invite.state === 'expired') {
    body = (
      <>
        <h1 className="text-2xl font-extrabold tracking-tight text-primary">{t.unavailableTitle}</h1>
        <p className="mt-2 text-sm text-muted">{t.unavailableBody}</p>
      </>
    )
  } else if (invite.state === 'accepted') {
    body = (
      <>
        <h1 className="text-2xl font-extrabold tracking-tight text-primary">{t.acceptedTitle}</h1>
        <p className="mt-2 text-sm text-muted">{t.acceptedBody}</p>
        <ButtonLink href="/" variant="dark" className="mt-6 w-full">{t.goToDashboard}</ButtonLink>
      </>
    )
  } else {
    const vars = { business: invite.business.name, role: m.roles[invite.role], email: invite.email, current: user?.email ?? '' }
    const sameEmail = user?.email?.toLowerCase() === invite.email.toLowerCase()
    body = (
      <>
        <h1 className="text-2xl font-extrabold tracking-tight text-primary">{fmt(t.title, vars)}</h1>
        <p className="mt-2 text-sm text-muted">{fmt(t.body, vars)}</p>
        <p className="mt-1 text-xs text-muted">{m.roleHints[invite.role]}</p>
        {!user ? (
          <>
            <p className="mt-6 text-sm font-semibold text-primary">{fmt(t.signInPrompt, vars)}</p>
            <SignInForm next={here} initialEmail={invite.email} googleEnabled={await googleSignInEnabled()} className="mt-3" />
          </>
        ) : sameEmail ? (
          <AcceptInviteButton token={token} />
        ) : (
          <>
            <Alert tone="warning" className="mt-6">{fmt(t.wrongAccount, vars)}</Alert>
            <form action={signOut.bind(null, here)} className="mt-4">
              <Button type="submit" variant="secondary" className="w-full">{t.switchAccount}</Button>
            </form>
          </>
        )}
      </>
    )
  }

  return (
    <main className="flex flex-1 items-center justify-center px-4 py-12">
      <div className="w-full max-w-sm">
        <div className="mb-8 flex items-center justify-between gap-4">
          {invite ? (
            <BusinessMark name={invite.business.name} logoUrl={invite.business.logoUrl} color={invite.business.color} size="lg" nameClassName="text-lg text-primary" />
          ) : (
            <span />
          )}
          <LanguageSwitch />
        </div>
        <div className="rounded-3xl border border-border bg-background p-7 shadow-xl shadow-primary/5">{body}</div>
        <p className="mt-6 text-center text-xs text-muted">
          <a href={marketingUrl('/')} target="_blank" rel="noreferrer" className="hover:text-primary">
            {m.common.poweredBy} <span className="font-semibold">{PLATFORM.name}</span>
          </a>
        </p>
      </div>
    </main>
  )
}
