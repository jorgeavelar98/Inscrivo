'use client'

import type { ReactNode } from 'react'
import { Button } from './Button'
import { Modal } from './Modal'

/** "Are you sure?" with a destructive or plain confirm button. The parent owns `open`. */
export function ConfirmDialog({
  open,
  onClose,
  onConfirm,
  title,
  description,
  confirmLabel,
  cancelLabel,
  destructive = false,
  busy = false,
  children,
}: {
  open: boolean
  onClose: () => void
  onConfirm: () => void
  title: string
  description?: ReactNode
  confirmLabel: string
  cancelLabel: string
  destructive?: boolean
  busy?: boolean
  children?: ReactNode
}) {
  return (
    <Modal
      closeLabel={cancelLabel}
      open={open}
      onClose={busy ? () => {} : onClose}
      title={title}
      description={description}
      footer={
        <>
          <Button variant="subtle" onClick={onClose} disabled={busy}>{cancelLabel}</Button>
          <Button variant={destructive ? 'danger' : 'dark'} onClick={onConfirm} disabled={busy}>{confirmLabel}</Button>
        </>
      }
    >
      {children}
    </Modal>
  )
}
