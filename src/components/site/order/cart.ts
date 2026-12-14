'use client'

import type { CartLine } from '@/lib/booking/order'
import type { Selections } from '@/lib/booking/pricing'
import { draftFiles, restoreDrafts, toAnswerInputs, type AnswerDrafts, type PickedFile } from '../booking/intake-files'

/** A cart line as the browser keeps it (answers keyed by question id until submit). */
export interface CartEntry {
  key: string
  itemId: string
  quantity: number
  selections: Selections
  notes: string
  answers: AnswerDrafts
  /** Picked files were lost in a page reload; the customer is asked to add them again */
  filesLost?: boolean
}

const storageKey = (businessId: string) => `inscrivo-cart:${businessId}`

/** The cart survives a refresh or a trip back to the menu page, in this tab only. */
export function loadCart(businessId: string): CartEntry[] {
  try {
    const raw = sessionStorage.getItem(storageKey(businessId))
    const parsed: unknown = raw ? JSON.parse(raw) : []
    if (!Array.isArray(parsed)) return []
    return (parsed as CartEntry[])
      .filter((e) => e && typeof e.itemId === 'string' && typeof e.quantity === 'number')
      .map((e) => {
        const { drafts, lost } = restoreDrafts(e.answers)
        return { ...e, answers: drafts, filesLost: e.filesLost || lost }
      })
  } catch {
    return []
  }
}

export function saveCart(businessId: string, cart: CartEntry[]) {
  try {
    if (cart.length) sessionStorage.setItem(storageKey(businessId), JSON.stringify(cart))
    else sessionStorage.removeItem(storageKey(businessId))
  } catch {
    // Private mode or storage full: the cart just won't survive a refresh
  }
}

/** The cart as the server takes it; `pending` counts files not uploaded yet (planning only). */
export function toCartLines(cart: CartEntry[], opts: { pending?: boolean } = {}): CartLine[] {
  return cart.map((e) => ({
    itemId: e.itemId,
    quantity: e.quantity,
    selections: e.selections,
    answers: toAnswerInputs(e.answers, opts),
    notes: e.notes.trim() || null,
  }))
}

export function cartFiles(cart: CartEntry[]): PickedFile[] {
  return cart.flatMap((e) => draftFiles(e.answers))
}

let counter = 0
export function newEntryKey(): string {
  counter += 1
  return `${Date.now().toString(36)}-${counter}`
}
