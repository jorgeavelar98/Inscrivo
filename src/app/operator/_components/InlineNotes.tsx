'use client'

import { useRef, useState } from 'react'

/** Click-to-edit notes cell. Calls onSave when the text actually changed and the field loses focus. */
export default function InlineNotes({
  value,
  onSave,
}: {
  value: string | null
  onSave: (next: string) => void
}) {
  const [editing, setEditing] = useState(false)
  const [buffer, setBuffer] = useState('')
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  function handleClick() {
    setBuffer(value ?? '')
    setEditing(true)
    setTimeout(() => textareaRef.current?.focus(), 0)
  }

  function handleBlur() {
    setEditing(false)
    if (buffer !== (value ?? '')) onSave(buffer)
  }

  if (editing) {
    return (
      <textarea
        ref={textareaRef}
        value={buffer}
        onChange={(e) => setBuffer(e.target.value)}
        onBlur={handleBlur}
        rows={3}
        className="w-full text-sm border border-gray-300 rounded px-2 py-1 resize-none focus:outline-none focus:ring-1 focus:ring-blue-500"
      />
    )
  }

  return (
    <span
      onClick={handleClick}
      className="text-sm text-gray-600 cursor-pointer hover:text-gray-900 block min-h-6"
    >
      {value || <span className="text-gray-300 italic text-xs">click to add</span>}
    </span>
  )
}
