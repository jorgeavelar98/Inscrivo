'use client'

import { CTA_KINDS, ORDER_PLATFORMS, ORDER_PLATFORM_LABELS, type CtaKind, type SiteContent } from '@/lib/site/schema'
import { getPrimaryAction } from '@/lib/site/nav'
import type { Entitlements } from '@/lib/entitlements'
import type { Vertical } from '@/lib/businesses/model'
import { orNull } from '@/lib/strings'
import { useMessages } from '@/lib/i18n/provider'
import { fmt } from '@/lib/i18n/locale'
import { Alert } from '@/components/ui/Alert'
import { Input } from '@/components/ui/Field'
import { FormField, FormSection } from '@/components/ui/Form'
import { Select } from '@/components/ui/Select'
import { SectionsForm } from '../SectionsForm'

type Values = Pick<SiteContent, 'hero' | 'cta' | 'orderLinks'>
type Choice = CtaKind | 'auto'

export interface HomeContext {
  name: string
  tagline: string | null
  phone: string | null
  entitlements: Entitlements
  vertical: Vertical
  /** A publicly listed appointment item can be booked online */
  bookable: boolean
  /** A publicly listed preorder item can be ordered for pickup */
  orderable: boolean
}

/** Website → Home: the hero's text, the site's main button and the ordering links. */
export function HomeEditor({ businessId, initial, context }: { businessId: string; initial: Values; context: HomeContext }) {
  const m = useMessages()
  const w = m.website

  return (
    <SectionsForm businessId={businessId} initial={initial} previewPage="/">
      {({ values, set, err }) => {
        const choice: Choice = values.cta?.kind ?? 'auto'
        const setCta = (patch: Partial<NonNullable<Values['cta']>>) =>
          set({ cta: { kind: values.cta?.kind ?? 'book', url: values.cta?.url ?? null, label: values.cta?.label ?? null, ...patch } })
        // The button as the site would show it without a custom label, for the label's hint
        const shown = getPrimaryAction({ contact: { email: null, phone: context.phone }, site: { ...emptySite, cta: values.cta ? { ...values.cta, label: null } : null }, entitlements: context.entitlements, vertical: context.vertical }, m, { bookable: context.bookable, orderable: context.orderable })
        const unavailable =
          choice === 'book' && !((context.bookable || context.orderable) && context.entitlements.booking) ? w.ctaBookUnavailable
          : choice === 'call' && !context.phone ? w.ctaCallUnavailable
          : null
        return (
          <>
            <FormSection title={w.heroTitle} description={w.heroTextHint}>
              <div className="flex flex-col gap-4">
                <FormField label={w.heroHeadline} hint={w.heroHeadlineHint} error={err('hero.headline')}>
                  {(p) => <Input {...p} maxLength={120} placeholder={context.name} value={values.hero.headline ?? ''} onChange={(e) => set({ hero: { ...values.hero, headline: orNull(e.target.value) } })} />}
                </FormField>
                <FormField label={w.heroSubheading} hint={w.heroSubheadingHint} error={err('hero.subheading')}>
                  {(p) => <Input {...p} maxLength={240} placeholder={context.tagline ?? ''} value={values.hero.subheading ?? ''} onChange={(e) => set({ hero: { ...values.hero, subheading: orNull(e.target.value) } })} />}
                </FormField>
              </div>
            </FormSection>

            <FormSection title={w.ctaTitle} description={w.ctaHint}>
              <div className="flex flex-col gap-4">
                <FormField label={w.ctaKind} hint={choice === 'auto' ? w.ctaAutoHint : undefined}>
                  {() => (
                    <Select<Choice> aria-label={w.ctaKind}
                      options={(['auto', ...CTA_KINDS] as Choice[]).map((k) => ({ value: k, label: w.ctaKinds[k] }))}
                      value={choice}
                      onChange={(kind) => set({ cta: kind === 'auto' ? null : { kind, url: kind === 'link' ? values.cta?.url ?? null : null, label: values.cta?.label ?? null } })} />
                  )}
                </FormField>
                {unavailable && <Alert tone="warning">{unavailable}</Alert>}
                {choice === 'link' && (
                  <FormField label={w.ctaUrl} required error={err('cta.url')}>
                    {(p) => <Input {...p} type="url" placeholder="https://" maxLength={500} value={values.cta?.url ?? ''} onChange={(e) => setCta({ url: orNull(e.target.value.trim()) })} />}
                  </FormField>
                )}
                {choice !== 'auto' && (
                  <FormField label={w.ctaLabel} hint={fmt(w.ctaLabelHint, { label: shown.label })} error={err('cta.label')}>
                    {(p) => <Input {...p} maxLength={40} value={values.cta?.label ?? ''} onChange={(e) => setCta({ label: orNull(e.target.value) })} />}
                  </FormField>
                )}
              </div>
            </FormSection>

            <FormSection title={w.orderLinksTitle} description={w.orderLinksHint}>
              <div className="flex flex-col gap-4">
                {ORDER_PLATFORMS.map((platform) => (
                  <FormField key={platform} label={platform === 'online' ? w.orderOwn : ORDER_PLATFORM_LABELS[platform]} error={err(`orderLinks.${platform}`)}>
                    {(p) => (
                      <Input {...p} type="url" placeholder="https://" maxLength={500} value={values.orderLinks[platform] ?? ''}
                        onChange={(e) => {
                          const orderLinks = { ...values.orderLinks }
                          const url = e.target.value.trim()
                          if (url) orderLinks[platform] = url
                          else delete orderLinks[platform]
                          set({ orderLinks })
                        }} />
                    )}
                  </FormField>
                ))}
              </div>
            </FormSection>
          </>
        )
      }}
    </SectionsForm>
  )
}

/** Only `site.cta` matters to getPrimaryAction; the rest is never read. */
const emptySite = {} as SiteContent
