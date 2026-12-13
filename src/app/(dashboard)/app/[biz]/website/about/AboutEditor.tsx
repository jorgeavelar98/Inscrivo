'use client'

import { SITE_LIMITS, type SiteContent } from '@/lib/site/schema'
import { orNull } from '@/lib/strings'
import { useMessages } from '@/lib/i18n/provider'
import { fmt } from '@/lib/i18n/locale'
import { Input } from '@/components/ui/Field'
import { FormField, FormSection, Textarea } from '@/components/ui/Form'
import { Select } from '@/components/ui/Select'
import { ImageUpload } from '@/components/dashboard/ImageUpload'
import { ListEditor } from '@/components/dashboard/ListEditor'
import { SectionsForm } from '../SectionsForm'

type Highlight = SiteContent['highlights'][number]
type Credential = SiteContent['credentials'][number]
type Values = Pick<SiteContent, 'highlights' | 'credentials'>

const CREDENTIAL_TYPES = ['license', 'certification', 'membership', 'award', 'other'] as const

/** Website → About: "Why choose us" highlights and licenses/credentials (the story is on Content). */
export function AboutEditor({ businessId, initial }: { businessId: string; initial: Values }) {
  const m = useMessages()
  const w = m.website

  return (
    <SectionsForm businessId={businessId} initial={initial} previewPage="/about">
      {({ values, listChange, err }) => (
        <>
          <FormSection title={w.highlightsTitle} description={w.highlightsHint}>
            <ListEditor<Highlight>
              items={values.highlights}
              onChange={listChange('highlights')}
              itemLabel={(h, i) => h.title.trim() || fmt(w.highlightN, { n: i + 1 })}
              newItem={() => ({ title: '', text: '' })}
              addLabel={w.addHighlight}
              max={SITE_LIMITS.highlights}
              empty={w.noHighlights}
              renderItem={(h, update, i) => (
                <div className="flex flex-col gap-4">
                  <FormField label={w.highlightTitle} required error={err(`highlights.${i}.title`)}>
                    {(p) => <Input {...p} maxLength={80} placeholder={w.highlightTitlePlaceholder} value={h.title} onChange={(e) => update({ title: e.target.value })} />}
                  </FormField>
                  <FormField label={w.highlightText} error={err(`highlights.${i}.text`)}>
                    {(p) => <Textarea {...p} rows={2} maxLength={400} value={h.text} onChange={(e) => update({ text: e.target.value })} />}
                  </FormField>
                </div>
              )}
            />
          </FormSection>

          <FormSection title={w.credentialsTitle} description={w.credentialsHint}>
            <ListEditor<Credential>
              items={values.credentials}
              onChange={listChange('credentials')}
              itemLabel={(c, i) => c.label.trim() || fmt(w.credentialN, { n: i + 1 })}
              newItem={() => ({ type: 'license', label: '', detail: null, image: null })}
              addLabel={w.addCredential}
              max={SITE_LIMITS.credentials}
              empty={w.noCredentials}
              renderItem={(c, update, i) => (
                <div className="grid gap-4 sm:grid-cols-[1fr_9rem]">
                  <div className="flex flex-col gap-4">
                    <FormField label={w.credentialType}>
                      {() => (
                        <Select aria-label={w.credentialType} options={CREDENTIAL_TYPES.map((t) => ({ value: t, label: w.credentialTypes[t] }))}
                          value={c.type} onChange={(type) => update({ type })} />
                      )}
                    </FormField>
                    <FormField label={w.credentialLabel} required error={err(`credentials.${i}.label`)}>
                      {(p) => <Input {...p} maxLength={120} placeholder={w.credentialLabelPlaceholder} value={c.label} onChange={(e) => update({ label: e.target.value })} />}
                    </FormField>
                    <FormField label={w.credentialDetail} error={err(`credentials.${i}.detail`)}>
                      {(p) => <Input {...p} maxLength={200} value={c.detail ?? ''} onChange={(e) => update({ detail: orNull(e.target.value) })} />}
                    </FormField>
                  </div>
                  <div>
                    <p className="mb-1.5 text-sm font-semibold">{w.credentialImage}</p>
                    <ImageUpload businessId={businessId} folder="site" aspect="aspect-square" fit="contain" label={w.credentialImage}
                      value={c.image} onChange={(image) => update({ image })} />
                  </div>
                </div>
              )}
            />
          </FormSection>
        </>
      )}
    </SectionsForm>
  )
}
