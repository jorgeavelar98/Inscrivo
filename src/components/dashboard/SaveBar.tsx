'use client'

import type { ReactNode } from 'react'
import { useMessages } from '@/lib/i18n/provider'
import { Button } from '@/components/ui/Button'

/**
 * The Save button pinned to the bottom of a dashboard form while it scrolls. Submits the form it
 * sits in, unless `onSave` is given (for editors that aren't a <form>). `children` go before the
 * button (e.g. a Cancel link).
 */
export function SaveBar({ pending, disabled, onSave, children }: { pending: boolean; disabled?: boolean; onSave?: () => void; children?: ReactNode }) {
  const m = useMessages()
  return (
    <div className="sticky bottom-4 z-10 mt-6 flex justify-end gap-2">
      {children}
      <Button type={onSave ? 'button' : 'submit'} onClick={onSave} variant="dark" size="lg" disabled={pending || disabled} className="shadow-xl">
        {pending ? m.common.saving : m.common.save}
      </Button>
    </div>
  )
}
