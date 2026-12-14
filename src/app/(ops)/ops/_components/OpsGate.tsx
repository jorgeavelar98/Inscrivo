import { NavLink } from '@/components/ui/navigation'
import type { ReactNode } from 'react'
import { Icon, type IconName } from '@/components/ui/Icon'
import { Wordmark } from '@/components/ui/Wordmark'
import { PLATFORM } from '@/lib/brand'

/** The full-screen frame of the operator pages shown outside the console: sign-in and 403. */
export default function OpsGate({ icon, title, children }: { icon: IconName; title: string; children: ReactNode }) {
  return (
    <div className="relative flex min-h-screen flex-1 items-center justify-center overflow-hidden bg-primary px-4 py-12 text-white">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -right-32 -top-32 h-96 w-96 rounded-full bg-accent/25 blur-3xl"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -bottom-40 -left-24 h-96 w-96 rounded-full bg-accent/10 blur-3xl"
      />
      <div className="relative w-full max-w-sm text-center">
        <Wordmark tone="light" className="text-3xl" />
        <span className="mx-auto mt-8 flex h-14 w-14 items-center justify-center rounded-full border border-white/15 bg-white/5 text-accent-light">
          <Icon name={icon} className="h-6 w-6" />
        </span>
        <h1 className="mt-5 text-xl font-bold">{title}</h1>
        {children}
        <NavLink href="/" className="mt-8 inline-flex items-center gap-2 text-sm font-medium text-white/80 underline-offset-4 hover:text-white hover:underline">
          Back to {PLATFORM.name}
        </NavLink>
      </div>
    </div>
  )
}
