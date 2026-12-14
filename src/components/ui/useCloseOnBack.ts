'use client'

import { useEffect, useRef } from 'react'

/**
 * Open dialogs, oldest first, each with the history entry it holds. One popstate listener serves
 * them all, so nested dialogs (a price dialog over an order) close in the right order.
 */
const open: Entry[] = []
/** popstate events caused by our own history.back() calls, which must not close anything */
let ownBacks = 0
let listening = false
/**
 * The entry of a dialog that just closed, removed on the next tick unless a dialog opens in the
 * meantime and takes it over: React's Strict Mode remounting an effect, or one dialog handing over
 * to the next (an order's details to its price dialog). Chrome fixes where history.back() goes
 * when it is called, so stepping back and pushing again in the same tick would leave the page.
 */
let leaving: { entry: Entry; timer: ReturnType<typeof setTimeout> } | null = null

/**
 * A dialog's history entry. `id` marks its state for popstate; `href` and `length` recognize it
 * later, because Next.js replaces the state on router.refresh() and after server actions,
 * dropping the mark while the user is still on the entry.
 */
interface Entry {
  id: string
  href: string
  length: number
  close: () => void
}

const currentEntry = () => (window.history.state as { __dialog?: string } | null)?.__dialog
/** Still on the entry the dialog pushed: no navigation (push or replace) since */
const onEntry = (entry: Entry) => window.location.href === entry.href && window.history.length === entry.length

function stepBack(entry: Entry) {
  if (!onEntry(entry)) return
  ownBacks++
  window.history.back()
}

function flushLeaving() {
  if (!leaving) return
  clearTimeout(leaving.timer)
  const { entry } = leaving
  leaving = null
  stepBack(entry)
}

function onPopState() {
  if (ownBacks > 0) {
    ownBacks--
    return
  }
  // Back (or Android's back gesture) left the entries of every dialog above the current one
  const current = currentEntry()
  while (open.length && open[open.length - 1].id !== current) open.pop()!.close()
}

/**
 * While `active`, the browser's Back button closes the dialog instead of leaving the page: opening
 * pushes a history entry for the same URL (Next.js keeps native pushState in sync with its router),
 * Back pops it and calls `onClose`. Closing the dialog any other way removes that entry again, so
 * history is as it was.
 */
export function useCloseOnBack(active: boolean, onClose: () => void) {
  const onCloseRef = useRef(onClose)
  useEffect(() => {
    onCloseRef.current = onClose
  })

  useEffect(() => {
    if (!active) return
    if (!listening) {
      window.addEventListener('popstate', onPopState)
      listening = true
    }
    let entry: Entry
    if (leaving && onEntry(leaving.entry)) {
      // Take over the entry of the dialog that just closed
      clearTimeout(leaving.timer)
      entry = { ...leaving.entry, close: () => onCloseRef.current() }
      leaving = null
    } else {
      flushLeaving()
      const id = Math.random().toString(36).slice(2)
      // Keep Next.js's own state (__NA, its router tree) so its popstate handling restores in place
      window.history.pushState({ ...(window.history.state ?? {}), __dialog: id }, '', window.location.href)
      entry = { id, href: window.location.href, length: window.history.length, close: () => onCloseRef.current() }
    }
    open.push(entry)
    return () => {
      const index = open.indexOf(entry)
      // Already gone: Back closed it
      if (index === -1) return
      open.splice(index, 1)
      // Closed by a button, Escape or the backdrop: step back off its entry (unless a link
      // navigated away meanwhile; the entry then stays behind as a harmless copy of this page)
      if (!onEntry(entry)) return
      flushLeaving()
      leaving = { entry, timer: setTimeout(flushLeaving, 0) }
    }
  }, [active])
}
