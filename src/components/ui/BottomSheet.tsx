'use client'

import { useEffect, useId, useRef, type ReactNode } from 'react'
import { cx } from './cx'
import { Icon } from './Icon'
import { useCloseOnBack } from './useCloseOnBack'

/**
 * A panel that slides up from the bottom on phones and sits centered on larger screens. Built on
 * <dialog> like Modal (focus trap, Escape, inert page). Used for item details in the booking flow.
 * The parent owns `open`; children render only while open.
 */
export function BottomSheet({
  open,
  onClose,
  title,
  footer,
  closeLabel = 'Close',
  className,
  children,
}: {
  open: boolean
  onClose: () => void
  title: ReactNode
  footer?: ReactNode
  closeLabel?: string
  className?: string
  children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const closedByParent = useRef(false)

  useEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    if (open && !dialog.open) dialog.showModal()
    else if (!open && dialog.open) {
      closedByParent.current = true
      dialog.close()
    }
  }, [open])

  useCloseOnBack(open, onClose)

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onClose={() => {
        if (closedByParent.current) closedByParent.current = false
        else onClose()
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
      className={cx(
        'max-h-[92dvh] w-full max-w-lg flex-col overflow-hidden bg-[var(--site-bg,white)] p-0 text-[var(--site-text,inherit)] shadow-2xl open:flex backdrop:bg-black/50 backdrop:backdrop-blur-sm',
        'mx-auto mb-0 mt-auto rounded-t-3xl sm:m-auto sm:rounded-3xl',
        className,
      )}
    >
      {open && (
        <>
          <div className="flex shrink-0 items-start justify-between gap-4 px-6 pb-2 pt-5">
            <h2 id={titleId} className="text-lg font-bold">{title}</h2>
            <button type="button" onClick={onClose} aria-label={closeLabel} className="-m-2.5 inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full opacity-60 hover:opacity-100">
              <Icon name="x" className="h-5 w-5" />
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-6 py-3">{children}</div>
          {footer && <div className="shrink-0 border-t border-[var(--site-border,#e5e7eb)] px-6 py-4">{footer}</div>}
        </>
      )}
    </dialog>
  )
}
