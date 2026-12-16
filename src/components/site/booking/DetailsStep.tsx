'use client'

import { useState } from 'react'
import { useTranslation } from '@/lib/i18n/provider'
import type { Channel } from '@/lib/booking/verification'
import { fieldClasses } from './shared'
import { BookerSignIn, Field, type Booker } from './BookerSignIn'

export type { Booker }

/**
 * Name, contact and the one-time code. The code proves the email (or phone, once SMS is turned
 * on) belongs to the customer; the server then remembers this device for a week.
 */
export function DetailsStep(props: {
  businessId: string
  /** Why we ask for a code (defaults to the booking wording) */
  note?: string
  phoneEnabled: boolean
  booker: Booker | null
  onBooker: (b: Booker | null) => void
  name: string
  setName: (v: string) => void
  phone: string
  setPhone: (v: string) => void
  notes: string
  setNotes: (v: string) => void
  showErrors: boolean
}) {
  const { m } = useTranslation()
  const b = m.book
  const { booker } = props
  const [channel, setChannel] = useState<Channel>('email')
  return (
    <div>
      <h2 className="mb-5 font-heading text-xl font-semibold md:text-2xl">{b.yourDetails}</h2>
      <div className="space-y-5">
        <BookerSignIn
          businessId={props.businessId}
          note={props.note}
          phoneEnabled={props.phoneEnabled}
          booker={booker}
          onBooker={(next) => {
            props.onBooker(next)
            if (!next) {
              props.setName('')
              props.setPhone('')
            }
          }}
          onChannel={setChannel}
          showErrors={props.showErrors}
        />

        <Field label={b.name} htmlFor="book-name" error={props.showErrors && !props.name.trim() ? b.nameRequired : null}>
          <input id="book-name" autoComplete="name" value={props.name} onChange={(e) => props.setName(e.target.value)} maxLength={120} className={fieldClasses} />
        </Field>
        {(booker?.channel ?? channel) === 'email' && (
          <Field label={b.phoneOptional} htmlFor="book-phone">
            <input id="book-phone" type="tel" autoComplete="tel" inputMode="tel" value={props.phone} onChange={(e) => props.setPhone(e.target.value)} maxLength={40} className={fieldClasses} />
          </Field>
        )}
        <Field label={b.notes} htmlFor="book-notes">
          <textarea id="book-notes" rows={3} value={props.notes} onChange={(e) => props.setNotes(e.target.value)} maxLength={1000} className={fieldClasses} />
        </Field>
      </div>
    </div>
  )
}
