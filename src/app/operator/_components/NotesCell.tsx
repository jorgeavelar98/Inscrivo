'use client'

import { useState } from 'react'
import { Button } from '@/components/ui/Button'
import { cx } from '@/components/ui/cx'
import { fieldClasses } from '@/components/ui/Field'
import { Icon } from '@/components/ui/Icon'
import { Modal } from '@/components/ui/Modal'

/**
 * A notes cell: a short preview in the table that opens a popup editor, so long notes never have
 * to fit the column. Calls onSave only when the text changed. Save, Cmd/Ctrl+Enter, Escape and a
 * tap outside all keep the edit (on a phone a tap beside the keyboard is how it's dismissed, and
 * losing a typed note there would be worse than saving it); Cancel discards it.
 */
export default function NotesCell({
  value,
  onSave,
  heading,
}: {
  value: string | null
  onSave: (next: string) => void
  /** What the notes belong to, shown under the popup title (e.g. the business name) */
  heading?: string
}) {
  const [open, setOpen] = useState(false)
  const [buffer, setBuffer] = useState('')

  function save() {
    setOpen(false)
    if (buffer !== (value ?? '')) onSave(buffer)
  }

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setBuffer(value ?? '')
          setOpen(true)
        }}
        aria-haspopup="dialog"
        className="group -mx-2 block min-h-7 pointer-coarse:min-h-10 w-[calc(100%+1rem)] rounded-lg px-2 py-1 text-left text-sm text-foreground/80 transition-colors hover:bg-neutral-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
      >
        {value ? (
          <span className="line-clamp-2 whitespace-pre-wrap">{value}</span>
        ) : (
          <span className="inline-flex items-center gap-1.5 text-xs italic text-muted/70 group-hover:text-muted">
            <Icon name="edit" className="h-3 w-3" />
            Add a note…
          </span>
        )}
      </button>

      <Modal
        open={open}
        onClose={save}
        title="Notes"
        description={heading}
        footer={
          <>
            <Button variant="subtle" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button onClick={save}>Save</Button>
          </>
        }
      >
        <textarea
          aria-label="Notes"
          value={buffer}
          onChange={(e) => setBuffer(e.target.value)}
          onFocus={(e) => e.currentTarget.setSelectionRange(buffer.length, buffer.length)}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') save()
          }}
          rows={6}
          placeholder="Anything worth remembering about this one…"
          className={cx(fieldClasses(), 'h-auto pointer-coarse:h-auto w-full resize-y py-2.5 leading-relaxed')}
        />
        <p className="mt-2 text-xs text-muted">Press ⌘/Ctrl + Enter to save.</p>
      </Modal>
    </>
  )
}
