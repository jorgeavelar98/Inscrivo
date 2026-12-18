'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { payDepositByCard, releaseHeldBooking } from '@/lib/payments/pay-actions'
import { holdSecondsLeft } from '@/lib/payments/hold'
import { useTranslation } from '@/lib/i18n/provider'
import { fmt } from '@/lib/i18n/locale'
import { Spinner } from '@/components/ui/Spinner'
import { siteButtonClasses } from '@/components/site/primitives'
import { cx } from '@/components/ui/cx'
import { goToCheckout } from '@/components/site/booking/shared'
import { isBusinessRefusal } from '@/lib/booking/customer-access'

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`

/**
 * Pay by card (Stripe Checkout), and for a held booking a countdown and "let the time go".
 * `canPay={false}`: a hold the business can't take card money for now, which can only be let go.
 */
export function PayActions({ businessId, token, amount, holdEndsAt, canPay = true, canRelease, manageHref, order }: {
  businessId: string
  token: string
  amount: string
  holdEndsAt: string | null
  canPay?: boolean
  canRelease: boolean
  manageHref: string
  order: boolean
}) {
  const { m } = useTranslation()
  const p = m.pay
  const router = useRouter()
  const [busy, setBusy] = useState<'pay' | 'release' | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [left, setLeft] = useState(() => (holdEndsAt ? holdSecondsLeft(holdEndsAt, new Date()) : null))

  useEffect(() => {
    if (!holdEndsAt) return
    const timer = setInterval(() => {
      const seconds = holdSecondsLeft(holdEndsAt, new Date())
      setLeft(seconds)
      // The hold is over: the page shows that (and Stripe no longer takes the payment)
      if (seconds <= 0) {
        clearInterval(timer)
        router.refresh()
      }
    }, 1000)
    return () => clearInterval(timer)
  }, [holdEndsAt, router])

  async function pay() {
    setBusy('pay')
    setError(null)
    const res = await payDepositByCard({ businessId, token })
    if (res.ok && res.data.url) return goToCheckout(res.data.url, token)
    setBusy(null)
    // Nothing to pay by card anymore (paid, let go, a new price, or the business stopped taking
    // cards, or can't take card money at all): the page, read again, shows where it stands and why
    if (res.ok || res.error === 'not_available' || isBusinessRefusal(res.error)) return router.refresh()
    setError(m.errors[res.error] ?? m.errors.unknown)
    if (res.error === 'hold_ended') router.refresh()
  }

  async function release() {
    setBusy('release')
    setError(null)
    const res = await releaseHeldBooking({ businessId, token })
    setBusy(null)
    setConfirming(false)
    if (!res.ok) return setError(m.errors[res.error] ?? m.errors.unknown)
    router.refresh()
  }

  return (
    <div className="mt-6">
      {left !== null && left > 0 && (
        <p className="mb-4 text-sm font-semibold tabular-nums" role="timer" aria-live="off">{fmt(p.endsIn, { time: clock(left) })}</p>
      )}
      {canPay && (
        <button type="button" onClick={pay} disabled={busy !== null} className={cx(siteButtonClasses('solid'), 'w-full sm:w-auto', busy && 'opacity-60')}>
          {busy === 'pay' && <Spinner className="h-4 w-4" />}
          {fmt(p.pay, { amount })}
        </button>
      )}
      {error && <p role="alert" className="mt-4 rounded-xl border border-site-border bg-site-surface px-4 py-3 text-sm font-medium">{error}</p>}

      {canRelease && !confirming && (
        <button type="button" onClick={() => setConfirming(true)} disabled={busy !== null} className="mt-6 block text-sm font-semibold text-site-muted underline">
          {p.release}
        </button>
      )}
      {canRelease && confirming && (
        <div className="mt-6 rounded-site border border-site-border bg-site-surface p-4 text-sm">
          <p>{p.releaseConfirm}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" onClick={release} disabled={busy !== null} className={siteButtonClasses('outline')}>
              {busy === 'release' && <Spinner className="h-4 w-4" />}
              {p.release}
            </button>
            <button type="button" onClick={() => setConfirming(false)} disabled={busy !== null} className={siteButtonClasses('solid')}>{p.keep}</button>
          </div>
        </div>
      )}
      <a href={manageHref} className="mt-8 block w-fit text-sm font-semibold text-brand">{order ? p.viewOrder : p.viewBooking}</a>
    </div>
  )
}
