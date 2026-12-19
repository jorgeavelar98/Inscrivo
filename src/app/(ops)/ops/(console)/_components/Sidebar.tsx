'use client'

import { NavLink } from '@/components/ui/navigation'
import type { ReactNode } from 'react'
import { AppShell, type ShellSection } from '@/components/ui/AppShell'
import { Icon } from '@/components/ui/Icon'
import { signOut } from '@/lib/auth/actions'
import { OPS_LOGIN_PATH } from '@/lib/operator-access'

/** Operator sections. Add a page under /ops and an entry here, and it gets a nav link. */
const OPERATOR_SECTIONS: ShellSection[] = [
  { href: '/ops', label: 'Clients', icon: 'users', exact: true },
  { href: '/ops/leads', label: 'Leads', icon: 'target' },
  { href: '/ops/onboard', label: 'Onboard', icon: 'sparkles' },
  { href: '/ops/settings', label: 'Settings', icon: 'settings' },
]

const signOutToLogin = signOut.bind(null, OPS_LOGIN_PATH)

/** On phones the sections are a bottom tab bar (the top bar's links scrolled sideways at 360px); sign out sits in More. */
const OPERATOR_TABS = OPERATOR_SECTIONS.map((s) => s.href)

export default function OperatorShell({ email, children }: { email: string; children: ReactNode }) {
  const publicSite = (
    <NavLink href="/" target="_blank" className="inline-flex items-center gap-2 text-sm text-white/60 transition-colors hover:text-white">
      <span className="max-lg:sr-only">View public site</span>
      <Icon name="external" className="h-3.5 w-3.5" />
    </NavLink>
  )
  const signOutButton = (
    <form action={signOutToLogin}>
      <button type="submit" title={`Signed in as ${email}`} className="inline-flex items-center gap-2 text-sm text-white/60 transition-colors hover:text-white">
        <Icon name="logout" className="h-3.5 w-3.5" />
        <span className="max-lg:sr-only">Sign out</span>
      </button>
    </form>
  )
  return (
    <AppShell
      homeHref="/ops"
      subtitle="Operator"
      navLabel="Operator sections"
      sections={OPERATOR_SECTIONS}
      footer={
        <div className="flex items-center gap-3 lg:flex-col lg:items-start">
          {publicSite}
          {signOutButton}
        </div>
      }
      bottomNav={{
        tabs: OPERATOR_TABS,
        moreLabel: 'More',
        closeLabel: 'Close',
        topAction: publicSite,
        sheetFooter: (
          <div className="space-y-3 text-sm">
            <p className="break-all text-muted">Signed in as {email}</p>
            <form action={signOutToLogin}>
              <button type="submit" className="inline-flex items-center gap-2 font-semibold text-primary">
                <Icon name="logout" className="h-4 w-4" />
                Sign out
              </button>
            </form>
          </div>
        ),
      }}
    >
      {children}
    </AppShell>
  )
}
