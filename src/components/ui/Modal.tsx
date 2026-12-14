'use client'

import { useEffect, useId, useRef, type ReactNode } from 'react'
import { cx } from './cx'
import { Icon } from './Icon'
import { useCloseOnBack } from './useCloseOnBack'

/**
 * A centered dialog over a dimmed backdrop, built on the native <dialog> element: the browser
 * handles focus trapping, Escape and keeping the page behind it inert. The X in the header (which
 * never scrolls away), Escape, a click on the backdrop and the browser's Back button all call
 * `onClose` (not when the parent itself sets `open` to false); the parent owns `open`. Children
 * and `footer` only render while open, so any state inside them starts fresh each time.
 */
export function Modal({
  open,
  onClose,
  title,
  description,
  footer,
  closeLabel = 'Close',
  className,
  children,
}: {
  open: boolean
  onClose: () => void
  title: string
  /** A line under the title, e.g. which record is being edited */
  description?: ReactNode
  /** Buttons along the bottom */
  footer?: ReactNode
  /** Name of the X button; pass m.common.close where messages are available */
  closeLabel?: string
  className?: string
  children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  // A drag that starts inside (selecting text) and ends on the backdrop is not a backdrop click
  const pressedBackdrop = useRef(false)
  // Set when the parent closes the dialog (open -> false), so the resulting native close event
  // isn't reported as the user dismissing it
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
      onMouseDown={(e) => {
        pressedBackdrop.current = e.target === e.currentTarget
      }}
      onClick={(e) => {
        if (pressedBackdrop.current && e.target === e.currentTarget) onClose()
      }}
      className={cx(
        'm-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-lg flex-col overflow-hidden rounded-2xl open:flex max-sm:mb-auto max-sm:mt-4 border border-border bg-background p-0 text-foreground shadow-2xl shadow-primary/30 backdrop:bg-primary/50 backdrop:backdrop-blur-sm',
        className,
      )}
    >
      {open && (
        <>
          <div className="flex shrink-0 items-start gap-3 pb-2 pl-6 pr-3 pt-4">
            <div className="min-w-0 flex-1 pt-2">
              <h2 id={titleId} className="break-words text-lg font-extrabold tracking-tight text-primary">
                {title}
              </h2>
              {description && <div className="mt-0.5 text-sm text-muted">{description}</div>}
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label={closeLabel}
              className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted transition-colors hover:bg-neutral-soft hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <Icon name="x" className="h-5 w-5" />
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-6 py-3">{children}</div>
          {footer && (
            <div className="flex shrink-0 items-center justify-end gap-2 border-t border-border bg-surface px-6 py-4">
              {footer}
            </div>
          )}
        </>
      )}
    </dialog>
  )
}
