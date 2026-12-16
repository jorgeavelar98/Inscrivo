import { describe, expect, it, vi } from 'vitest'
import { goToCheckout } from './shared'

describe('goToCheckout', () => {
  const token = 'a'.repeat(40) + '_-9'

  function stubWindow() {
    const calls: string[] = []
    const listeners: ((e: { persisted: boolean }) => void)[] = []
    const win = {
      history: { replaceState: vi.fn((_s: unknown, _t: string, url: string) => calls.push(`replace ${url}`)) },
      location: { assign: vi.fn((url: string) => calls.push(`assign ${url}`)), reload: vi.fn(() => calls.push('reload')) },
      addEventListener: vi.fn((_type: string, fn: (e: { persisted: boolean }) => void) => listeners.push(fn)),
    }
    return { win, calls, listeners }
  }

  it('makes Back land on the pay page before leaving for Stripe', () => {
    const { win, calls } = stubWindow()
    goToCheckout('https://checkout.stripe.com/c/pay/cs_test', token, win as never)
    expect(calls).toEqual([`replace /booking/${token}/pay?canceled=1`, 'assign https://checkout.stripe.com/c/pay/cs_test'])
    expect(win.addEventListener).toHaveBeenCalledWith('pageshow', expect.any(Function))
  })

  it('reloads a page restored from the back-forward cache, and only then', () => {
    const { win, calls, listeners } = stubWindow()
    goToCheckout('https://checkout.stripe.com/c/pay/cs_test', token, win as never)
    listeners[0]({ persisted: false })
    expect(calls).not.toContain('reload')
    listeners[0]({ persisted: true })
    expect(calls.at(-1)).toBe('reload')
  })
})
