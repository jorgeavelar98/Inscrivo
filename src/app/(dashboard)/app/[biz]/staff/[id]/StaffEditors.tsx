'use client'

import { useState, useTransition } from 'react'
import { NavLink } from '@/components/ui/navigation'
import { useRouter } from 'next/navigation'
import { addStaffTimeOff, removeStaffTimeOff, saveStaffHours, saveStaffServices, updateStaff } from '@/lib/staff/actions'
import type { StaffDetail } from '@/lib/staff/data'
import { STAFF_COLORS, STAFF_LIMITS, type StaffProfile } from '@/lib/staff/model'
import { useMessages } from '@/lib/i18n/provider'
import { Alert } from '@/components/ui/Alert'
import { Card } from '@/components/ui/Card'
import { Input } from '@/components/ui/Field'
import { Checkbox, FormField, FormSection, Switch, Textarea } from '@/components/ui/Form'
import { useToast } from '@/components/ui/Toast'
import { cx } from '@/components/ui/cx'
import { SaveBar } from '@/components/dashboard/SaveBar'
import { ImageUpload } from '@/components/dashboard/ImageUpload'
import { HoursEditor } from '@/components/dashboard/HoursEditor'
import { ClosuresEditor } from '@/components/dashboard/ClosuresEditor'

/** One staff member's page: profile, the services they offer, their hours and their time off. */
export function StaffEditors({ businessId, slug, detail, timezone, today }: { businessId: string; slug: string; detail: StaffDetail; timezone: string; today: string }) {
  const m = useMessages()
  const s = m.staff
  const staffId = detail.staff.id
  return (
    <div className="space-y-8">
      <ProfileForm businessId={businessId} detail={detail} />
      <ServicesForm businessId={businessId} slug={slug} detail={detail} />
      <HoursEditor
        initial={detail.week}
        timezone={timezone}
        title={s.hoursTitle}
        hint={s.hoursHint}
        inherit={{ initial: detail.sameAsBusiness, label: s.sameAsBusiness, hint: s.sameAsBusinessHint }}
        save={(week) => saveStaffHours({ businessId, staffId, week })}
      />
      <ClosuresEditor
        closures={detail.timeOff}
        today={today}
        labels={{ title: s.timeOffTitle, hint: s.timeOffHint, empty: s.timeOffEmpty }}
        add={(closure) => addStaffTimeOff({ businessId, staffId, closure })}
        remove={(id) => removeStaffTimeOff({ businessId, staffId, id })}
      />
    </div>
  )
}

/** Saves through a server action, then toasts and refreshes; returns the save handler and state. */
function useSave() {
  const m = useMessages()
  const toast = useToast()
  const router = useRouter()
  const [pending, start] = useTransition()
  const save = (action: () => Promise<{ ok: true } | { ok: false; error: keyof typeof m.errors }>) =>
    start(async () => {
      const result = await action()
      if (result.ok) {
        toast(m.common.saved)
        router.refresh()
      } else {
        toast(m.errors[result.error], 'danger')
      }
    })
  return { save, pending }
}

function ProfileForm({ businessId, detail }: { businessId: string; detail: StaffDetail }) {
  const m = useMessages()
  const s = m.staff
  const initial: StaffProfile = { name: detail.staff.name, bio: detail.staff.bio, photo: detail.staff.photo, color: detail.staff.color, isActive: detail.staff.isActive }
  const [v, setV] = useState(initial)
  const { save, pending } = useSave()
  const dirty = JSON.stringify(v) !== JSON.stringify(initial)
  const set = (patch: Partial<StaffProfile>) => setV((p) => ({ ...p, ...patch }))

  return (
    <Card className="p-6 sm:p-8">
      <form onSubmit={(e) => { e.preventDefault(); save(() => updateStaff({ businessId, id: detail.staff.id, profile: v })) }} noValidate>
        <FormSection title={s.profileTitle} description={s.profileHint}>
          <div className="grid gap-6 sm:grid-cols-[1fr_9rem]">
            <div className="flex flex-col gap-4">
              <FormField label={s.name} required>
                {(p) => <Input {...p} maxLength={STAFF_LIMITS.name} value={v.name} onChange={(e) => set({ name: e.target.value })} />}
              </FormField>
              <FormField label={s.bio}>
                {(p) => <Textarea {...p} rows={3} maxLength={STAFF_LIMITS.bio} value={v.bio ?? ''} onChange={(e) => set({ bio: e.target.value || null })} />}
              </FormField>
              <fieldset>
                <legend className="mb-1.5 text-sm font-semibold">{s.color}</legend>
                <div className="flex flex-wrap gap-2">
                  {STAFF_COLORS.map((color) => (
                    <button key={color} type="button" aria-label={color} aria-pressed={v.color.toLowerCase() === color}
                      onClick={() => set({ color })}
                      className={cx('h-8 w-8 rounded-full ring-offset-2 transition', v.color.toLowerCase() === color ? 'ring-2 ring-primary' : 'hover:scale-110')}
                      style={{ backgroundColor: color }} />
                  ))}
                </div>
              </fieldset>
              <Switch checked={v.isActive} onCheckedChange={(isActive) => set({ isActive })} label={s.active} description={s.activeHint} />
            </div>
            <div>
              <p className="mb-1.5 text-sm font-semibold">{s.photo}</p>
              <ImageUpload businessId={businessId} folder="staff" aspect="aspect-square" label={s.photo} value={v.photo} onChange={(photo) => set({ photo })} />
            </div>
          </div>
        </FormSection>
        <SaveBar pending={pending} disabled={!dirty || !v.name.trim()} onDiscard={dirty ? () => setV(initial) : undefined} />
      </form>
    </Card>
  )
}

function ServicesForm({ businessId, slug, detail }: { businessId: string; slug: string; detail: StaffDetail }) {
  const m = useMessages()
  const s = m.staff
  const [offered, setOffered] = useState<string[]>(detail.offered.filter((id) => detail.services.some((x) => x.id === id)))
  const initial = detail.offered.filter((id) => detail.services.some((x) => x.id === id))
  const { save, pending } = useSave()
  const dirty = [...offered].sort().join() !== [...initial].sort().join()

  return (
    <Card className="p-6 sm:p-8">
      <form onSubmit={(e) => { e.preventDefault(); save(() => saveStaffServices({ businessId, staffId: detail.staff.id, itemIds: offered })) }} noValidate>
        <FormSection title={s.servicesTitle} description={s.servicesHint}>
          {detail.services.length ? (
            <div className="flex flex-col gap-2">
              {detail.services.map((item) => (
                <Checkbox key={item.id} label={item.name} checked={offered.includes(item.id)}
                  onChange={(e) => setOffered((o) => (e.target.checked ? [...o, item.id] : o.filter((id) => id !== item.id)))} />
              ))}
            </div>
          ) : (
            <Alert tone="info">
              {s.servicesEmpty} <NavLink href={`/${slug}/catalog`} className="font-semibold underline">{s.openCatalog}</NavLink>
            </Alert>
          )}
        </FormSection>
        {detail.services.length > 0 && <SaveBar pending={pending} disabled={!dirty} onDiscard={dirty ? () => setOffered(initial) : undefined} />}
      </form>
    </Card>
  )
}
