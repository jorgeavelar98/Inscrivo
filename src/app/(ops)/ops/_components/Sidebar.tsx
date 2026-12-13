'use client'

import Link from 'next/link'
import type { ReactNode } from 'react'
import { AppShell, type ShellSection } from '@/components/ui/AppShell'
import { Icon } from '@/components/ui/Icon'

/** Operator sections. Add a page under /ops and an entry here, and it gets a nav link. */
const OPERATOR_SECTIONS: ShellSection[] = [
  { href: '/ops', label: 'Clients', icon: 'users', exact: true },
  { href: '/ops/leads', label: 'Leads', icon: 'target' },
]

export default function OperatorShell({ children }: { children: ReactNode }) {
  return (
    <AppShell
      homeHref="/ops"
      subtitle="Operator"
      navLabel="Operator sections"
      sections={OPERATOR_SECTIONS}
      footer={
        <Link href="/" target="_blank" className="inline-flex items-center gap-2 text-sm text-white/60 transition-colors hover:text-white">
          <span className="max-lg:sr-only">View public site</span>
          <Icon name="external" className="h-3.5 w-3.5" />
        </Link>
      }
    >
      {children}
    </AppShell>
  )
}
