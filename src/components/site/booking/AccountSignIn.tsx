'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Spinner } from '@/components/ui/Spinner'
import { forgetBooker } from '@/lib/booking/flow-actions'
import { useTranslation } from '@/lib/i18n/provider'
import { fmt } from '@/lib/i18n/locale'
import { BookerSignIn } from './BookerSignIn'

/** /account signed out: the booking flow's code step; once verified, the page reads the bookings. */
export function AccountSignIn({ businessId, phoneEnabled }: { businessId: string; phoneEnabled: boolean }) {
  const { m } = useTranslation()
  const router = useRouter()
  return (
    <div className="mt-6">
      <BookerSignIn businessId={businessId} note={m.account.signInNote} phoneEnabled={phoneEnabled} booker={null} onBooker={(b) => b && router.refresh()} />
    </div>
  )
}

/** Who is signed in, and signing out (this business, this device) */
export function AccountWho({ businessId, destination }: { businessId: string; destination: string }) {
  const { m } = useTranslation()
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  async function signOut() {
    setBusy(true)
    await forgetBooker({ businessId })
    router.refresh()
  }
  return (
    <p className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-site-muted">
      <span className="min-w-0 break-all">{fmt(m.account.signedInAs, { destination })}</span>
      <button type="button" onClick={signOut} disabled={busy} className="inline-flex items-center gap-1.5 font-semibold text-brand underline-offset-2 hover:underline">
        {busy && <Spinner className="h-3.5 w-3.5" />}
        {m.account.signOut}
      </button>
    </p>
  )
}
