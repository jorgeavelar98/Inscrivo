'use client'

import { useEffect, useRef, useState } from 'react'
import { cx } from '@/components/ui/cx'
import { Icon, type IconName } from '@/components/ui/Icon'

/**
 * The async clipboard API only exists on secure pages (https or localhost), so a phone opening the
 * dev server over a LAN address has none; fall back to the old select-and-copy trick there.
 */
async function writeToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    const area = document.createElement('textarea')
    area.value = text
    area.setAttribute('readonly', '')
    area.style.cssText = 'position:fixed;top:0;left:0;opacity:0;font-size:16px'
    document.body.appendChild(area)
    area.select()
    try {
      return document.execCommand('copy')
    } catch {
      return false
    } finally {
      area.remove()
    }
  }
}

/** Copies `value` to the clipboard and briefly shows "Copied" (or "Copy failed") in place of `label`. */
export default function CopyButton({
  value,
  label,
  icon = 'copy',
  className,
}: {
  value: string
  label: string
  icon?: IconName
  className?: string
}) {
  const [status, setStatus] = useState<'idle' | 'copied' | 'failed'>('idle')
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])

  async function handleCopy() {
    const ok = await writeToClipboard(value)
    setStatus(ok ? 'copied' : 'failed')
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setStatus('idle'), ok ? 1500 : 2500)
  }

  return (
    <button
      type="button"
      onClick={handleCopy}
      title={value}
      className={cx(
        '-mx-1.5 inline-flex max-w-full items-center gap-1.5 rounded-md px-1.5 py-1 pointer-coarse:py-2.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent',
        status === 'copied' ? 'text-success' : status === 'failed' ? 'text-danger' : 'text-muted hover:text-primary',
        className,
      )}
    >
      <Icon name={status === 'copied' ? 'check' : status === 'failed' ? 'x' : icon} className="h-3.5 w-3.5" />
      <span className="truncate">{status === 'copied' ? 'Copied' : status === 'failed' ? 'Copy failed' : label}</span>
    </button>
  )
}
