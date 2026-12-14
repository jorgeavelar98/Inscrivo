'use client'

import { useState } from 'react'
import { inviteMember } from '@/lib/team/actions'
import { INVITE_TTL_DAYS } from '@/lib/team/rules'
import type { Role } from '@/lib/rbac'
import { useMessages } from '@/lib/i18n/provider'
import { fmt } from '@/lib/i18n/locale'
import { Modal } from '@/components/ui/Modal'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Field'
import { FormField } from '@/components/ui/Form'
import { Alert } from '@/components/ui/Alert'
import CopyButton from '@/components/ui/CopyButton'
import { RolePicker } from '@/components/dashboard/RolePicker'
import { useActionRunner } from '@/components/dashboard/useActionRunner'

export interface IssuedInvite {
  email: string
  url: string
  emailed: boolean
}

/** The link that was just issued: shown once (only its hash is stored), with a copy button. */
export function InviteLinkPanel({ invite }: { invite: IssuedInvite }) {
  const m = useMessages()
  const t = m.team
  return (
    <div className="space-y-3">
      <Alert tone={invite.emailed ? 'success' : 'warning'}>
        {fmt(invite.emailed ? t.sentEmailed : t.sentNotEmailed, { email: invite.email })}
      </Alert>
      <div className="flex items-center gap-2 rounded-xl border border-border bg-surface px-3 py-2.5">
        <span className="min-w-0 flex-1 truncate font-mono text-xs text-primary">{invite.url}</span>
        <CopyButton value={invite.url} label={m.common.copy} />
      </div>
      <p className="text-xs text-muted">{fmt(t.linkHint, { email: invite.email, days: INVITE_TTL_DAYS })}</p>
    </div>
  )
}

/** Invite by email and role; after sending, shows the link to share. */
export function InviteDialog({ open, onClose, businessId, businessName, roles }: {
  open: boolean
  onClose: () => void
  businessId: string
  businessName: string
  roles: Role[]
}) {
  const m = useMessages()
  const t = m.team
  const { run, pending } = useActionRunner()
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<Role>(roles.includes('member') ? 'member' : roles[0])
  const [issued, setIssued] = useState<IssuedInvite | null>(null)

  function close() {
    setEmail('')
    setIssued(null)
    onClose()
  }

  function send(e: React.FormEvent) {
    e.preventDefault()
    const to = email.trim().toLowerCase()
    run(() => inviteMember({ businessId, email: to, role }), { onSuccess: (data) => setIssued({ email: to, ...data }) })
  }

  return (
    <Modal
      closeLabel={m.common.close}
      open={open}
      onClose={close}
      title={issued ? t.sentTitle : fmt(t.inviteTitle, { business: businessName })}
      description={issued ? undefined : t.inviteHint}
      footer={
        issued ? (
          <Button variant="dark" onClick={close}>{m.common.done}</Button>
        ) : (
          <>
            <Button variant="subtle" onClick={close} disabled={pending}>{m.common.cancel}</Button>
            <Button variant="dark" type="submit" form="invite-form" disabled={pending || !email.trim()}>{pending ? t.sending : t.send}</Button>
          </>
        )
      }
    >
      {issued ? (
        <InviteLinkPanel invite={issued} />
      ) : (
        <form id="invite-form" onSubmit={send} className="space-y-5">
          <FormField label={t.emailLabel} required>
            {(p) => <Input {...p} type="email" autoComplete="off" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder={m.auth.emailPlaceholder} />}
          </FormField>
          <RolePicker roles={roles} value={role} onChange={setRole} label={t.roleLabel} />
        </form>
      )}
    </Modal>
  )
}
