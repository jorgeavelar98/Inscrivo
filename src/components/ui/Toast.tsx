'use client'

import { createContext, useCallback, useContext, useState, type ReactNode } from 'react'
import { cx } from './cx'
import { Icon } from './Icon'
import { toneBadgeClasses, type Tone } from './tones'

interface ToastItem {
  id: number
  message: ReactNode
  tone: Tone
}

const ToastContext = createContext<((message: ReactNode, tone?: Tone) => void) | null>(null)

/** Short-lived notices ("Saved", "Couldn't save"). Wrap a layout once; call useToast() anywhere. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([])

  const show = useCallback((message: ReactNode, tone: Tone = 'success') => {
    const id = Date.now() + Math.random()
    setItems((list) => [...list.slice(-2), { id, message, tone }])
    setTimeout(() => setItems((list) => list.filter((t) => t.id !== id)), 4000)
  }, [])

  return (
    <ToastContext.Provider value={show}>
      {children}
      <div aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-[calc(var(--bottom-nav)+1rem)] z-[60] flex flex-col items-center gap-2 px-4 sm:bottom-[calc(var(--bottom-nav)+1.5rem)]">
        {items.map((t) => (
          <div
            key={t.id}
            className={cx(
              'pointer-events-auto flex max-w-md items-center gap-2 rounded-xl bg-background px-4 py-3 text-sm font-medium shadow-xl shadow-primary/15 ring-1',
              toneBadgeClasses[t.tone],
            )}
          >
            <Icon name={t.tone === 'danger' ? 'alert' : 'check'} className="h-4 w-4" />
            {t.message}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  )
}

export function useToast(): (message: ReactNode, tone?: Tone) => void {
  const show = useContext(ToastContext)
  if (!show) throw new Error('useToast must be used within a ToastProvider')
  return show
}
