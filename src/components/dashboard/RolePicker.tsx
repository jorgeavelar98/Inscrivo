'use client'

import { useId } from 'react'
import type { Role } from '@/lib/rbac'
import { useMessages } from '@/lib/i18n/provider'
import { cx } from '@/components/ui/cx'

/** Radio cards for a team role, each with what it can do. Offer only the roles the user may grant. */
export function RolePicker({ roles, value, onChange, label }: { roles: Role[]; value: Role; onChange: (role: Role) => void; label: string }) {
  const m = useMessages()
  const name = useId()
  return (
    <fieldset>
      <legend className="mb-1.5 text-sm font-semibold text-foreground">{label}</legend>
      <div className="grid gap-2">
        {roles.map((role) => (
          <label
            key={role}
            className={cx(
              'flex cursor-pointer items-start gap-3 rounded-xl border px-3.5 py-3 transition-colors',
              value === role ? 'border-primary bg-neutral-soft' : 'border-border hover:border-muted/50',
            )}
          >
            <input type="radio" name={name} value={role} checked={value === role} onChange={() => onChange(role)} className="mt-1 accent-primary" />
            <span>
              <span className="block text-sm font-semibold text-primary">{m.roles[role]}</span>
              <span className="block text-xs text-muted">{m.roleHints[role]}</span>
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  )
}
