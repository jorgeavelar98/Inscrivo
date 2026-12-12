'use client'

import { useEffect, useId, useLayoutEffect, useRef, useState, type FocusEvent, type KeyboardEvent } from 'react'

const GAP = 6
const MARGIN = 8

/**
 * Puts the open panel just under its trigger (above it when there's no room), inside the viewport.
 * The panel is a top-layer popover, so it draws above everything and a table's or card's
 * overflow can't clip it; that is also why it's placed with viewport coordinates.
 */
function place(panel: HTMLElement, trigger: HTMLElement) {
  const rect = trigger.getBoundingClientRect()
  const viewportWidth = document.documentElement.clientWidth
  const viewportHeight = window.innerHeight

  panel.style.inset = 'auto'
  panel.style.margin = '0'
  panel.style.minWidth = `${rect.width}px`
  panel.style.maxWidth = `${viewportWidth - MARGIN * 2}px`
  panel.style.maxHeight = 'none'

  const natural = panel.offsetHeight
  const below = viewportHeight - rect.bottom - GAP - MARGIN
  const above = rect.top - GAP - MARGIN
  const placeAbove = natural > below && above > below
  const height = Math.max(Math.min(natural, placeAbove ? above : below), 120)

  panel.style.maxHeight = `${height}px`
  panel.style.top = `${placeAbove ? rect.top - GAP - height : rect.bottom + GAP}px`
  panel.style.left = `${Math.max(Math.min(rect.left, viewportWidth - panel.offsetWidth - MARGIN), MARGIN)}px`
}

/**
 * Classes for the panel element. `[&:popover-open]:flex` rather than a plain `flex`, which would
 * override the browser's display:none and leave a closed panel visible. `z-50` only matters in the
 * fallback below, where the panel is a plain fixed element instead of a top-layer popover.
 */
export const popoverPanelClasses =
  'z-50 m-0 flex-col overflow-hidden rounded-xl border border-border bg-background p-0 text-foreground shadow-xl shadow-primary/10 [&:popover-open]:flex'

/**
 * Browsers before the Popover API (Safari < 17, older Android WebViews) have no showPopover().
 * There the panel is shown and hidden by display, and `position: fixed` (which place() relies on
 * and which isn't clipped by a table's overflow) is set directly.
 */
function supportsPopover(panel: HTMLElement): boolean {
  return 'showPopover' in panel
}

/**
 * The open/close behaviour shared by every dropdown (Select, MultiSelect, BadgeSelect): a trigger
 * button and a panel that opens under it. Spread the returned props onto the three elements:
 *
 *   <div {...rootProps}><button {...triggerProps}>…</button><div {...panelProps} className={popoverPanelClasses}>…</div></div>
 *
 * Render the panel's contents only while `open`. The panel closes on Escape (focus returns to the
 * trigger), a click outside, or tabbing out. Scrolling or resizing the page moves the panel with
 * its trigger (it closes only if the trigger scrolls out of view). `onOpen` and `onClose` run once
 * per open/close, whichever way it happens; `onClose` is told `discard` when the panel was
 * dismissed rather than confirmed, so a draft choice shouldn't be applied.
 */
export function usePopover({
  onOpen,
  onClose,
}: { onOpen?: () => void; onClose?: (discard: boolean) => void } = {}) {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  // Closing can be triggered twice at once (a click elsewhere also moves focus); only the first counts
  const isOpen = useRef(false)
  const panelId = useId()

  function openMenu() {
    if (isOpen.current) return
    isOpen.current = true
    setOpen(true)
    onOpen?.()
  }

  function closeMenu(returnFocus = false, discard = false) {
    if (!isOpen.current) return
    isOpen.current = false
    setOpen(false)
    onClose?.(discard)
    if (returnFocus) triggerRef.current?.focus()
  }

  function toggle() {
    if (isOpen.current) closeMenu()
    else openMenu()
  }

  // Show or hide the panel to match `open`, and place it once its contents have rendered
  useLayoutEffect(() => {
    const panel = panelRef.current
    const trigger = triggerRef.current
    if (!panel || !trigger) return
    const native = supportsPopover(panel)
    if (open) {
      if (native) {
        if (!panel.matches(':popover-open')) panel.showPopover()
      } else {
        panel.style.position = 'fixed'
        panel.style.display = 'flex'
      }
      place(panel, trigger)
    } else if (native) {
      if (panel.matches(':popover-open')) panel.hidePopover()
    } else {
      panel.style.display = 'none'
    }
  }, [open])

  useEffect(() => {
    if (!open) return
    // A mouse press outside closes at once. A touch can't: pointerdown fires when a finger lands,
    // before anyone knows whether it's a tap or the start of a scroll, and a scroll must leave the
    // menu open. So touch and pen close on pointerup, which a scroll never reaches (the browser
    // sends pointercancel instead). Not `click`: iOS Safari doesn't deliver clicks for taps on
    // plain page space.
    const closeIfOutside = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) closeMenu()
    }
    const handlePointerDown = (e: PointerEvent) => {
      if (e.pointerType === 'mouse') closeIfOutside(e)
    }
    const handlePointerUp = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') closeIfOutside(e)
    }
    // The panel follows its trigger as the page scrolls (scrolling inside the panel's own list
    // doesn't count), and is dismissed once the trigger has left the screen. A swipe that reaches
    // the end of a long list can scroll the page, so closing on any scroll would be too eager.
    const handleScroll = (e: Event) => {
      const panel = panelRef.current
      const trigger = triggerRef.current
      if (!panel || !trigger || panel.contains(e.target as Node)) return
      const rect = trigger.getBoundingClientRect()
      if (rect.bottom < 0 || rect.top > window.innerHeight) closeMenu(false, true)
      else place(panel, trigger)
    }
    // Resizes also happen when a phone's browser bars show or hide, so just re-place the panel
    const handleResize = () => {
      if (panelRef.current && triggerRef.current) place(panelRef.current, triggerRef.current)
    }
    document.addEventListener('pointerdown', handlePointerDown)
    document.addEventListener('pointerup', handlePointerUp)
    window.addEventListener('scroll', handleScroll, true)
    window.addEventListener('resize', handleResize)
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown)
      document.removeEventListener('pointerup', handlePointerUp)
      window.removeEventListener('scroll', handleScroll, true)
      window.removeEventListener('resize', handleResize)
    }
  })

  // The system "back" (Android's back button or gesture) dismisses the menu instead of leaving the
  // page. A popover="manual" panel isn't wired to it, so ask for it explicitly where supported.
  useEffect(() => {
    if (!open || !('CloseWatcher' in window)) return
    // Not in TypeScript's DOM types yet
    const { CloseWatcher } = window as unknown as {
      CloseWatcher: new () => { onclose: (() => void) | null; destroy: () => void }
    }
    const watcher = new CloseWatcher()
    watcher.onclose = () => closeMenu(true, true)
    return () => watcher.destroy()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  return {
    open,
    openMenu,
    closeMenu,
    toggle,
    rootProps: {
      ref: rootRef,
      onKeyDown: (e: KeyboardEvent) => {
        if (e.key === 'Escape' && isOpen.current) {
          // Also stops an enclosing dialog from treating this Escape as its own
          e.preventDefault()
          e.stopPropagation()
          closeMenu(true)
        }
      },
      onBlur: (e: FocusEvent) => {
        // Tabbing out closes it. A null relatedTarget (some browsers don't focus a clicked
        // control) isn't leaving, and real outside clicks are handled by pointerdown.
        if (e.relatedTarget && !rootRef.current?.contains(e.relatedTarget as Node)) closeMenu()
      },
    },
    triggerProps: {
      ref: triggerRef,
      'aria-expanded': open,
      'aria-controls': open ? panelId : undefined,
      onClick: toggle,
    },
    panelProps: { ref: panelRef, id: panelId, popover: 'manual' as const },
  }
}
