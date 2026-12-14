'use client'

import { useState } from 'react'
import { changeMemberRole, removeMember, renewInvite, revokeInvite } from '@/lib/team/actions'
import type { Team, TeamInvite, TeamMember } from '@/lib/team/data'
import { assignableRoles, teamChangeProblem, type TeamActor } from '@/lib/team/rules'
import type { Role } from '@/lib/rbac'
import { useTranslation } from '@/lib/i18n/provider'
import { fmt } from '@/lib/i18n/locale'
import { Card } from '@/components/ui/Card'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Icon } from '@/components/ui/Icon'
import { ActionMenu, type ActionMenuItem } from '@/components/ui/ActionMenu'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { Modal } from '@/components/ui/Modal'
import type { Tone } from '@/components/ui/tones'
import { useActionRunner } from '@/components/dashboard/useActionRunner'
import { InviteDialog, InviteLinkPanel, type IssuedInvite } from './InviteDialog'

const ROLE_TONES: Record<Role, Tone> = { owner: 'highlight', admin: 'info', member: 'neutral', support: 'neutral' }

/** Members and open invites of one business, with invite, role change, removal and revoke. */
export function TeamManager({ businessId, businessName, actor, team }: { businessId: string; businessName: string; actor: TeamActor; team: Team }) {
  const { m, locale } = useTranslation()
  const t = m.team
  const { run, pending } = useActionRunner()
  const [inviting, setInviting] = useState(false)
  const [removing, setRemoving] = useState<TeamMember | null>(null)
  const [revoking, setRevoking] = useState<TeamInvite | null>(null)
  const [issued, setIssued] = useState<IssuedInvite | null>(null)

  const roles = assignableRoles(actor)
  const owners = team.members.filter((mb) => mb.role === 'owner').length
  const date = (iso: string) => new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(new Date(iso))

  function memberActions(member: TeamMember): ActionMenuItem[] {
    const roleItems = roles
      .filter((r) => teamChangeProblem(actor, member, { kind: 'role', role: r }, owners) === null)
      .map((r) => ({
        label: fmt(t.changeRole, { role: m.roles[r] }),
        icon: 'users' as const,
        onSelect: () => run(() => changeMemberRole({ businessId, userId: member.userId, role: r }), { success: t.roleUpdated }),
      }))
    const canRemove = teamChangeProblem(actor, member, { kind: 'remove' }, owners) === null
    return [...roleItems, ...(canRemove ? [{ label: t.remove, icon: 'trash' as const, danger: true, onSelect: () => setRemoving(member) }] : [])]
  }

  return (
    <div className="space-y-6">
      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-6 py-4">
          <div>
            <h2 className="font-bold text-primary">{t.members}</h2>
            <p className="text-sm text-muted">{t.membersHint}</p>
          </div>
          {roles.length > 0 && (
            <Button variant="dark" onClick={() => setInviting(true)}>
              <Icon name="plus" className="h-4 w-4" />
              {t.inviteButton}
            </Button>
          )}
        </div>
        <ul className="divide-y divide-border">
          {team.members.map((member) => {
            const label = member.name ?? member.email
            const actions = memberActions(member)
            return (
              <li key={member.userId} className="flex items-center gap-3 px-6 py-3.5">
                <span aria-hidden="true" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-neutral-soft text-sm font-bold text-primary">
                  {label.slice(0, 1).toUpperCase()}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold text-primary">
                    {label}
                    {member.userId === actor.userId && <span className="ml-2 text-xs font-medium text-muted">({t.you})</span>}
                  </p>
                  <p className="truncate text-xs text-muted">
                    {member.name ? `${member.email} · ` : ''}
                    {fmt(t.joined, { date: date(member.joinedAt) })}
                  </p>
                </div>
                <Badge tone={ROLE_TONES[member.role]}>{m.roles[member.role]}</Badge>
                {actions.length > 0 ? (
                  <ActionMenu label={fmt(t.actionsFor, { name: label })} items={actions.map((a) => ({ ...a, disabled: pending }))} />
                ) : (
                  <span className="w-8" aria-hidden="true" />
                )}
              </li>
            )
          })}
        </ul>
      </Card>

      <Card className="overflow-hidden">
        <div className="border-b border-border px-6 py-4">
          <h2 className="font-bold text-primary">{t.invites}</h2>
        </div>
        {team.invites.length === 0 ? (
          <p className="px-6 py-5 text-sm text-muted">{t.noInvites}</p>
        ) : (
          <ul className="divide-y divide-border">
            {team.invites.map((invite) => {
              const manageable = roles.includes(invite.role)
              const expired = invite.state === 'expired'
              return (
                <li key={invite.id} className="flex items-center gap-3 px-6 py-3.5">
                  <span aria-hidden="true" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-dashed border-border text-muted">
                    <Icon name="mail" className="h-4 w-4" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-primary">{invite.email}</p>
                    <p className="text-xs text-muted">{fmt(expired ? t.expiredOn : t.expires, { date: date(invite.expiresAt) })}</p>
                  </div>
                  <Badge tone={expired ? 'warning' : 'neutral'}>{expired ? m.inviteStatus.expired : m.roles[invite.role]}</Badge>
                  {manageable ? (
                    <ActionMenu
                      label={fmt(t.actionsFor, { name: invite.email })}
                      items={[
                        {
                          label: t.newLink,
                          icon: 'send',
                          disabled: pending,
                          onSelect: () => run(() => renewInvite({ businessId, inviteId: invite.id }), { onSuccess: (data) => setIssued({ email: invite.email, ...data }) }),
                        },
                        { label: t.revoke, icon: 'x', danger: true, disabled: pending, onSelect: () => setRevoking(invite) },
                      ]}
                    />
                  ) : (
                    <span className="w-8" aria-hidden="true" />
                  )}
                </li>
              )
            })}
          </ul>
        )}
      </Card>

      {roles.length > 0 && <InviteDialog open={inviting} onClose={() => setInviting(false)} businessId={businessId} businessName={businessName} roles={roles} />}

      <Modal closeLabel={m.common.close} open={issued !== null} onClose={() => setIssued(null)} title={t.sentTitle} footer={<Button variant="dark" onClick={() => setIssued(null)}>{m.common.done}</Button>}>
        {issued && <InviteLinkPanel invite={issued} />}
      </Modal>

      <ConfirmDialog
        open={removing !== null}
        onClose={() => setRemoving(null)}
        title={fmt(t.removeTitle, { name: removing?.name ?? removing?.email ?? '' })}
        description={t.removeBody}
        confirmLabel={t.remove}
        cancelLabel={m.common.cancel}
        destructive
        busy={pending}
        onConfirm={() => {
          const target = removing
          if (target) run(() => removeMember({ businessId, userId: target.userId }), { success: t.removed, onDone: () => setRemoving(null) })
        }}
      />

      <ConfirmDialog
        open={revoking !== null}
        onClose={() => setRevoking(null)}
        title={fmt(t.revokeTitle, { email: revoking?.email ?? '' })}
        description={t.revokeBody}
        confirmLabel={t.revoke}
        cancelLabel={m.common.cancel}
        destructive
        busy={pending}
        onConfirm={() => {
          const target = revoking
          if (target) run(() => revokeInvite({ businessId, inviteId: target.id }), { success: t.revoked, onDone: () => setRevoking(null) })
        }}
      />
    </div>
  )
}
