'use client'

import type { ReactNode } from 'react'
import { useMessages } from '@/lib/i18n/provider'
import { Button } from '@/components/ui/Button'

/**
 * The Save button pinned to the bottom of a dashboard form while it scrolls. Submits the form it
 * sits in, unless `onSave` is given (for editors that aren't a <form>). `children` go before the
 * button (e.g. a Cancel link). `onDiscard` adds a "Discard changes" button that puts the form
 * back as it was saved: pass it only while there are unsaved changes.
 */
export function SaveBar({ pending, disabled, onSave, onDiscard, children }: { pending: boolean; disabled?: boolean; onSave?: () => void; onDiscard?: () => void; children?: ReactNode }) {
  const m = useMessages()
  return (
    <div className="sticky bottom-[calc(var(--bottom-nav)+1rem)] z-10 mt-6 flex justify-end gap-2">
      {children}
      {onDiscard && (
        <Button onClick={onDiscard} variant="secondary" size="lg" disabled={pending} className="shadow-xl">
          {m.common.discardChanges}
        </Button>
      )}
      <Button type={onSave ? 'button' : 'submit'} onClick={onSave} variant="dark" size="lg" disabled={pending || disabled} className="shadow-xl">
        {pending ? m.common.saving : m.common.save}
      </Button>
    </div>
  )
}
