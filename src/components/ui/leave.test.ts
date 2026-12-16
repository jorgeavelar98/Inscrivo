import { describe, expect, it, vi } from 'vitest'
import { leaveFor } from './leave'

describe('leaveFor', () => {
  function stubWindow() {
    const listeners: ((e: { persisted: boolean }) => void)[] = []
    const win = {
      location: { assign: vi.fn(), reload: vi.fn() },
      addEventListener: vi.fn((_type: string, fn: (e: { persisted: boolean }) => void) => listeners.push(fn)),
    }
    return { win, listeners }
  }

  it('leaves for the page, ready to reload if Back restores this one from the back-forward cache', () => {
    const { win, listeners } = stubWindow()
    leaveFor('https://connect.stripe.com/setup/x', win as never)
    expect(win.addEventListener).toHaveBeenCalledWith('pageshow', expect.any(Function))
    expect(win.location.assign).toHaveBeenCalledWith('https://connect.stripe.com/setup/x')
    // A fresh load (not from the cache) is left alone
    listeners[0]({ persisted: false })
    expect(win.location.reload).not.toHaveBeenCalled()
    listeners[0]({ persisted: true })
    expect(win.location.reload).toHaveBeenCalledTimes(1)
  })
})
