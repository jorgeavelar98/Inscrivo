'use client'

import { useState, useTransition, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { fieldErrorsUnder } from '@/lib/actions'
import { saveSiteSections } from '@/lib/site/actions'
import type { SiteSections } from '@/lib/site/sections'
import { useMessages } from '@/lib/i18n/provider'
import { Alert } from '@/components/ui/Alert'
import { Card } from '@/components/ui/Card'
import { useToast } from '@/components/ui/Toast'
import { SaveBar } from '@/components/dashboard/SaveBar'
import { usePreviewDraft } from './WebsitePreview'

export interface SectionsFormApi<T extends SiteSections> {
  values: T
  set: (patch: Partial<T>) => void
  /** For changes that land later (uploads): computes the patch from the latest values */
  setWith: (fn: (values: T) => Partial<T>) => void
  /** A ListEditor `onChange` for one list section */
  listChange: <K extends keyof T>(key: K) => (update: (items: T[K]) => T[K]) => void
  /** The first error for a field path such as `reviews.0.author` */
  err: (path: string) => string | undefined
  /** True while saving */
  pending: boolean
}

/**
 * The frame of the Reviews, Gallery and About tabs: holds the sections being edited, saves them
 * with saveSiteSections (only these keys; the rest of the site is kept) and shows field errors.
 * `previewPage`: the site page the phone preview opens for this tab.
 */
export function SectionsForm<T extends SiteSections>({ businessId, initial, previewPage, children }: { businessId: string; initial: T; previewPage: string; children: (api: SectionsFormApi<T>) => ReactNode }) {
  const m = useMessages()
  const toast = useToast()
  const router = useRouter()
  const [values, setValues] = useState<T>(initial)
  const [errors, setErrors] = useState<Record<string, string[]>>({})
  const [pending, start] = useTransition()
  const dirty = JSON.stringify(values) !== JSON.stringify(initial)
  usePreviewDraft({ site: values }, previewPage)
  // The server's messages are zod's English; show a short translated one instead
  const fieldMessage = (raw: string | undefined) => (raw === undefined ? undefined : /expected string to have >=1 characters/.test(raw) ? m.common.required : m.common.checkField)

  function save(e: React.FormEvent) {
    e.preventDefault()
    setErrors({})
    start(async () => {
      const result = await saveSiteSections({ businessId, values })
      if (result.ok) {
        toast(m.common.saved)
        router.refresh()
      } else {
        setErrors(fieldErrorsUnder(result.fieldErrors, 'values'))
        toast(m.errors[result.error], 'danger')
      }
    })
  }

  return (
    <Card className="p-6 sm:p-8">
      <form onSubmit={save} noValidate>
        {Object.keys(errors).length > 0 && <Alert tone="danger" className="mb-6">{m.errors.invalid}</Alert>}
        {children({ values, set: (patch) => setValues((v) => ({ ...v, ...patch })), setWith: (fn) => setValues((v) => ({ ...v, ...fn(v) })), listChange: (key) => (update) => setValues((v) => ({ ...v, [key]: update(v[key]) })), err: (path) => fieldMessage(errors[path]?.[0]), pending })}
        <SaveBar pending={pending} disabled={!dirty} onDiscard={dirty ? () => { setValues(initial); setErrors({}) } : undefined} />
      </form>
    </Card>
  )
}
