'use client'

import type { CartLine } from '@/lib/booking/order'
import type { Selections } from '@/lib/booking/pricing'

/** A cart line as the browser keeps it (answers keyed by question id until submit). */
export interface CartEntry {
  key: string
  itemId: string
  quantity: number
  selections: Selections
  notes: string
  answers: Record<string, string>
}

const storageKey = (businessId: string) => `inscrivo-cart:${businessId}`

/** The cart survives a refresh or a trip back to the menu page, in this tab only. */
export function loadCart(businessId: string): CartEntry[] {
  try {
    const raw = sessionStorage.getItem(storageKey(businessId))
    const parsed: unknown = raw ? JSON.parse(raw) : []
    return Array.isArray(parsed) ? (parsed as CartEntry[]).filter((e) => e && typeof e.itemId === 'string' && typeof e.quantity === 'number') : []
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

export function toCartLines(cart: CartEntry[]): CartLine[] {
  return cart.map((e) => ({
    itemId: e.itemId,
    quantity: e.quantity,
    selections: e.selections,
    answers: Object.entries(e.answers).map(([fieldId, value]) => ({ fieldId, value })),
    notes: e.notes.trim() || null,
  }))
}

let counter = 0
export function newEntryKey(): string {
  counter += 1
  return `${Date.now().toString(36)}-${counter}`
}
