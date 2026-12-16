'use client'

import { useState } from 'react'
import { useTranslation } from '@/lib/i18n/provider'
import { fmt } from '@/lib/i18n/locale'
import { forgetBooker, sendBookingCode, verifyBookingCode, type CodeProblem } from '@/lib/booking/flow-actions'
import type { Channel } from '@/lib/booking/verification'
import { cx } from '@/components/ui/cx'
import { Spinner } from '@/components/ui/Spinner'
import { siteButtonClasses } from '../primitives'
import { fieldClasses } from './shared'

export interface Booker {
  channel: Channel
  destination: string
}

export function Field({ label, htmlFor, error, children }: { label: string; htmlFor: string; error?: string | null; children: React.ReactNode }) {
  return (
    <div>
      <label htmlFor={htmlFor} className="mb-1.5 block text-sm font-semibold">{label}</label>
      {children}
      {error && <p className="mt-1.5 text-sm font-medium text-brand">{error}</p>}
    </div>
  )
}

/**
 * The customer's one-time code, by email (or phone, once SMS is on): it proves the address is
 * theirs, and the server remembers this device for this business for a week. Once signed in, it
 * shows who and "Not you?". Used by /book, /order and /account.
 */
export function BookerSignIn({ businessId, note, phoneEnabled, booker, onBooker, onChannel, showErrors = false }: {
  businessId: string
  /** Why we ask for a code (defaults to the booking wording) */
  note?: string
  phoneEnabled: boolean
  booker: Booker | null
  onBooker: (b: Booker | null) => void
  /** The channel being verified (email or SMS), as the customer switches */
  onChannel?: (c: Channel) => void
  showErrors?: boolean
}) {
  const { m } = useTranslation()
  const b = m.book
  const [channel, setChannel] = useState<Channel>('email')
  const [destination, setDestination] = useState('')
  const [sentTo, setSentTo] = useState<string | null>(null)
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)

  function describe(p: CodeProblem | string): string {
    return (b.codeErrors as Record<string, string>)[p] ?? (m.errors as Record<string, string>)[p] ?? m.errors.unknown
  }

  async function send() {
    setBusy(true)
    setProblem(null)
    const res = await sendBookingCode({ businessId, channel, destination })
    setBusy(false)
    if (!res.ok) return setProblem(describe(res.error))
    if ('problem' in res.data) return setProblem(describe(res.data.problem))
    setSentTo(res.data.masked)
    setCode('')
  }

  async function verify() {
    setBusy(true)
    setProblem(null)
    const res = await verifyBookingCode({ businessId, channel, destination, code })
    setBusy(false)
    if (!res.ok) return setProblem(describe(res.error === 'invalid' ? 'wrong' : res.error))
    if ('problem' in res.data) return setProblem(describe(res.data.problem))
    setSentTo(null)
    onBooker({ channel, destination: res.data.destination })
  }

  async function notMe() {
    await forgetBooker({ businessId })
    onBooker(null)
  }

  const props = { note, phoneEnabled, showErrors }
  return (
    <>
      {booker ? (
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-site-border bg-site-surface px-4 py-3 text-sm">
          <span>{fmt(b.verifiedAs, { destination: booker.destination })}</span>
          <button type="button" onClick={notMe} className="font-semibold text-brand underline-offset-2 hover:underline">{b.notYou}</button>
        </p>
      ) : (
        <div className="rounded-xl border border-site-border bg-site-surface p-4">
          {!sentTo ? (
            <form
              onSubmit={(e) => {
                e.preventDefault()
                void send()
              }}
              className="space-y-3"
            >
              <p className="text-sm text-site-muted">{props.note ?? b.whyVerify}</p>
              <Field label={channel === 'email' ? b.email : b.phone} htmlFor="book-destination" error={problem}>
                <input
                  id="book-destination"
                  type={channel === 'email' ? 'email' : 'tel'}
                  autoComplete={channel === 'email' ? 'email' : 'tel'}
                  inputMode={channel === 'email' ? 'email' : 'tel'}
                  required
                  value={destination}
                  onChange={(e) => setDestination(e.target.value)}
                  className={fieldClasses}
                />
              </Field>
              <div className="flex flex-wrap items-center gap-3">
                <button type="submit" disabled={busy || !destination.trim()} className={cx(siteButtonClasses('solid'), (busy || !destination.trim()) && 'opacity-60')}>
                  {busy && <Spinner className="h-4 w-4" />}
                  {b.sendCode}
                </button>
                {props.phoneEnabled && (
                  <button type="button" onClick={() => { const next = channel === 'email' ? 'sms' : 'email'; setChannel(next); onChannel?.(next); setDestination(''); setProblem(null) }} className="text-sm font-semibold text-brand">
                    {channel === 'email' ? b.usePhone : b.useEmail}
                  </button>
                )}
              </div>
              {props.showErrors && !problem && <p className="text-sm font-medium text-brand">{b.verifyFirst}</p>}
            </form>
          ) : (
            <form
              onSubmit={(e) => {
                e.preventDefault()
                void verify()
              }}
              className="space-y-3"
            >
              <p className="text-sm">{fmt(b.codeSent, { destination: sentTo })}</p>
              <Field label={b.code} htmlFor="book-code" error={problem}>
                <input
                  id="book-code"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  pattern="\d{6}"
                  maxLength={6}
                  required
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  className={cx(fieldClasses, 'max-w-48 font-mono text-xl tracking-[0.4em]')}
                  autoFocus
                />
              </Field>
              <div className="flex flex-wrap items-center gap-3">
                <button type="submit" disabled={busy || code.length !== 6} className={cx(siteButtonClasses('solid'), (busy || code.length !== 6) && 'opacity-60')}>
                  {busy && <Spinner className="h-4 w-4" />}
                  {b.verify}
                </button>
                <button type="button" disabled={busy} onClick={send} className="text-sm font-semibold text-brand">{b.resend}</button>
              </div>
            </form>
          )}
        </div>
      )}

    </>
  )
}
