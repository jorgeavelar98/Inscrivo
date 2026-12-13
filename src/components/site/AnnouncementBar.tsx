'use client'

import { useState, useSyncExternalStore } from 'react'
import { useMessages } from '@/lib/i18n/provider'
import { Icon } from '@/components/ui/Icon'
import { cx } from '@/components/ui/cx'

const subscribe = () => () => {}

/** A dismissible notice above the header; dismissing remembers this exact text. */
export function AnnouncementBar({ text, tone, storageKey }: { text: string; tone: 'info' | 'warning' | 'promo'; storageKey: string }) {
  const m = useMessages()
  const key = `announce:${storageKey}`
  const dismissedText = useSyncExternalStore(subscribe, () => localStorage.getItem(key), () => null)
  const [hidden, setHidden] = useState(false)
  if (hidden || dismissedText === text) return null
  return (
    <div className={cx('relative px-10 py-2 text-center text-sm font-medium', tone === 'warning' ? 'bg-amber-100 text-amber-900' : 'bg-brand text-brand-contrast')}>
      {text}
      <button type="button" aria-label={m.site.dismiss} className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 opacity-70 hover:opacity-100"
        onClick={() => {
          localStorage.setItem(key, text)
          setHidden(true)
        }}>
        <Icon name="x" className="h-4 w-4" />
      </button>
    </div>
  )
}
