'use client'

import { useState } from 'react'

/** Copies `value` to the clipboard and briefly shows "copied!" in place of `label`. */
export default function CopyButton({
  value,
  label,
  className = '',
}: {
  value: string
  label: string
  className?: string
}) {
  const [copied, setCopied] = useState(false)

  function handleCopy() {
    navigator.clipboard.writeText(value)
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }

  return (
    <button onClick={handleCopy} title={value} className={className}>
      {copied ? 'copied!' : label}
    </button>
  )
}
