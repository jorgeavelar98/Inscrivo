'use client'

import { useState, useTransition } from 'react'
import { NavLink, useNavigation } from '@/components/ui/navigation'
import { createStaff, reorderStaff } from '@/lib/staff/actions'
import type { StaffListEntry } from '@/lib/staff/data'
import { STAFF_LIMITS } from '@/lib/staff/model'
import { mediaUrl } from '@/lib/media'
import { fmt } from '@/lib/i18n/locale'
import { useMessages } from '@/lib/i18n/provider'
import { useActionRunner } from '@/components/dashboard/useActionRunner'
import { Alert } from '@/components/ui/Alert'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Input } from '@/components/ui/Field'
import { FormField } from '@/components/ui/Form'
import { Icon } from '@/components/ui/Icon'
import { Modal } from '@/components/ui/Modal'
import { MoveButtons } from '@/components/ui/MoveButtons'

/** The staff list: who takes bookings, in the order customers see them, with reorder and add. */
export function StaffList({ businessId, slug, staff, limit }: { businessId: string; slug: string; staff: StaffListEntry[]; limit: number | null }) {
  const m = useMessages()
  const s = m.staff
  const { run, pending } = useActionRunner()
  const [adding, setAdding] = useState(false)
  const active = staff.filter((p) => p.isActive).length
  const atLimit = limit !== null && active >= limit

  function move(index: number, direction: -1 | 1) {
    const ids = staff.map((p) => p.id)
    const [id] = ids.splice(index, 1)
    ids.splice(index + direction, 0, id)
    run(() => reorderStaff({ businessId, ids }))
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted">{active <= 1 ? s.soloHint : null}</p>
        <Button variant="dark" onClick={() => setAdding(true)} disabled={atLimit}>
          <Icon name="plus" className="h-4 w-4" />
          {s.add}
        </Button>
      </div>
      {atLimit && <Alert tone="info">{fmt(s.limit, { n: limit })}</Alert>}
      <Card className="divide-y divide-border">
        {staff.map((p, i) => {
          const photo = mediaUrl(p.photo)
          return (
            <div key={p.id} className="flex items-center gap-4 px-4 py-3 sm:px-6">
              {photo ? (
                // eslint-disable-next-line @next/next/no-img-element -- owner uploads
                <img src={photo} alt="" className="h-11 w-11 shrink-0 rounded-full object-cover" style={{ boxShadow: `0 0 0 2px ${p.color}` }} />
              ) : (
                <span aria-hidden="true" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full font-bold text-white" style={{ backgroundColor: p.color }}>
                  {p.name.slice(0, 1).toUpperCase()}
                </span>
              )}
              <div className="min-w-0 flex-1">
                <NavLink href={`/${slug}/staff/${p.id}`} className="font-semibold text-foreground hover:underline" aria-label={fmt(s.edit, { name: p.name })}>
                  {p.name}
                </NavLink>
                <div className="mt-1 flex flex-wrap gap-1.5">
                  {!p.isActive && <Badge tone="neutral">{s.inactive}</Badge>}
                  <Badge tone={p.services ? 'info' : 'warning'}>{p.services ? fmt(s.servicesCount, { n: p.services }) : s.noServices}</Badge>
                  <Badge tone="neutral">{p.ownHours ? s.ownHours : s.businessHours}</Badge>
                </div>
              </div>
              <MoveButtons onMove={(d) => move(i, d)} canUp={i > 0} canDown={i < staff.length - 1} disabled={pending}
                upLabel={fmt(s.moveUp, { name: p.name })} downLabel={fmt(s.moveDown, { name: p.name })} />
            </div>
          )
        })}
      </Card>
      <Modal closeLabel={m.common.close} open={adding} onClose={() => setAdding(false)} title={s.newTitle}>
        <AddStaffForm businessId={businessId} slug={slug} onDone={() => setAdding(false)} />
      </Modal>
    </div>
  )
}

function AddStaffForm({ businessId, slug, onDone }: { businessId: string; slug: string; onDone: () => void }) {
  const m = useMessages()
  const { navigate } = useNavigation()
  const [name, setName] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()

  function submit(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    start(async () => {
      const result = await createStaff({ businessId, name })
      if (!result.ok) return setError(m.errors[result.error])
      onDone()
      navigate(`/${slug}/staff/${result.data.id}`)
    })
  }

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-4">
      <FormField label={m.staff.name} required error={error}>
        {(p) => <Input {...p} autoFocus maxLength={STAFF_LIMITS.name} placeholder={m.staff.namePlaceholder} value={name} onChange={(e) => setName(e.target.value)} />}
      </FormField>
      <div className="flex justify-end gap-2">
        <Button variant="subtle" onClick={onDone}>{m.common.cancel}</Button>
        <Button type="submit" variant="dark" disabled={pending || !name.trim()}>{m.staff.create}</Button>
      </div>
    </form>
  )
}
