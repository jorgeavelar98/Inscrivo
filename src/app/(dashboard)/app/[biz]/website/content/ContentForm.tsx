'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { saveSiteContent } from '@/lib/site/actions'
import { SOCIAL_PLATFORMS, type Address, type Contact, type SiteContent, type SocialPlatform } from '@/lib/site/schema'
import { useMessages } from '@/lib/i18n/provider'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Input } from '@/components/ui/Field'
import { FormField, FormSection, Textarea } from '@/components/ui/Form'
import { Alert } from '@/components/ui/Alert'
import { useToast } from '@/components/ui/Toast'

type SiteFields = Pick<SiteContent, 'tagline' | 'description' | 'story' | 'foundedYear' | 'social' | 'announcement' | 'seo'>
interface Values {
  name: string
  contact: Contact
  address: Address
  site: SiteFields
}

const SOCIAL_LABELS: Record<SocialPlatform, string> = {
  instagram: 'Instagram', facebook: 'Facebook', tiktok: 'TikTok', yelp: 'Yelp', google: 'Google', whatsapp: 'WhatsApp', website: 'Website',
}

/** Empty inputs are stored as null so optional sections disappear from the site. */
const orNull = (v: string) => (v.trim() === '' ? null : v)

export function ContentForm({ businessId, initial }: { businessId: string; initial: Values }) {
  const m = useMessages()
  const w = m.website
  const toast = useToast()
  const router = useRouter()
  const [v, setV] = useState<Values>(initial)
  const [errors, setErrors] = useState<Record<string, string[]>>({})
  const [pending, start] = useTransition()

  const site = (patch: Partial<SiteFields>) => setV((x) => ({ ...x, site: { ...x.site, ...patch } }))
  const contact = (patch: Partial<Contact>) => setV((x) => ({ ...x, contact: { ...x.contact, ...patch } }))
  const address = (patch: Partial<Address>) => setV((x) => ({ ...x, address: { ...x.address, ...patch } }))
  const err = (key: string) => errors[key]

  function save(e: React.FormEvent) {
    e.preventDefault()
    setErrors({})
    start(async () => {
      const result = await saveSiteContent({ businessId, ...v })
      if (result.ok) {
        toast(m.common.saved)
        router.refresh()
      } else {
        setErrors(result.fieldErrors ?? {})
        toast(m.errors[result.error], 'danger')
      }
    })
  }

  return (
    <Card className="p-6 sm:p-8">
      <form onSubmit={save}>
        {Object.keys(errors).length > 0 && <Alert tone="danger" className="mb-6">{m.errors.invalid}</Alert>}

        <FormSection title={w.sectionIdentity} description={w.sectionIdentityHint}>
          <FormField label={w.businessName} required error={err('name')}>{(p) => <Input {...p} value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} />}</FormField>
          <FormField label={w.tagline} error={err('site.tagline')}>
            {(p) => <Input {...p} maxLength={160} placeholder={w.taglinePlaceholder} value={v.site.tagline ?? ''} onChange={(e) => site({ tagline: orNull(e.target.value) })} />}
          </FormField>
          <FormField label={w.descriptionLabel} error={err('site.description')}>
            {(p) => <Textarea {...p} maxLength={600} rows={3} value={v.site.description ?? ''} onChange={(e) => site({ description: orNull(e.target.value) })} />}
          </FormField>
          <FormField label={w.story} hint={w.storyHint} error={err('site.story')}>
            {(p) => <Textarea {...p} rows={6} value={v.site.story ?? ''} onChange={(e) => site({ story: orNull(e.target.value) })} />}
          </FormField>
          <FormField label={w.foundedYear} error={err('site.foundedYear')}>
            {(p) => (
              <Input {...p} type="number" min={1800} max={2100} className="w-32" value={v.site.foundedYear ?? ''}
                onChange={(e) => site({ foundedYear: e.target.value ? Number(e.target.value) : null })} />
            )}
          </FormField>
        </FormSection>

        <FormSection title={w.sectionContact}>
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField label={w.phone} error={err('contact.phone')}>{(p) => <Input {...p} type="tel" value={v.contact.phone ?? ''} onChange={(e) => contact({ phone: orNull(e.target.value) })} />}</FormField>
            <FormField label={w.email} error={err('contact.email')}>{(p) => <Input {...p} type="email" value={v.contact.email ?? ''} onChange={(e) => contact({ email: orNull(e.target.value) })} />}</FormField>
          </div>
          <FormField label={w.addressLine1}>{(p) => <Input {...p} value={v.address.line1 ?? ''} onChange={(e) => address({ line1: orNull(e.target.value) })} />}</FormField>
          <FormField label={w.addressLine2}>{(p) => <Input {...p} value={v.address.line2 ?? ''} onChange={(e) => address({ line2: orNull(e.target.value) })} />}</FormField>
          <div className="grid gap-4 sm:grid-cols-3">
            <FormField label={w.city}>{(p) => <Input {...p} value={v.address.city ?? ''} onChange={(e) => address({ city: orNull(e.target.value) })} />}</FormField>
            <FormField label={w.state}>{(p) => <Input {...p} value={v.address.state ?? ''} onChange={(e) => address({ state: orNull(e.target.value) })} />}</FormField>
            <FormField label={w.postalCode}>{(p) => <Input {...p} value={v.address.postalCode ?? ''} onChange={(e) => address({ postalCode: orNull(e.target.value) })} />}</FormField>
          </div>
        </FormSection>

        <FormSection title={w.sectionSocial} description={w.sectionSocialHint}>
          <div className="grid gap-4 sm:grid-cols-2">
            {SOCIAL_PLATFORMS.map((platform) => (
              <FormField key={platform} label={SOCIAL_LABELS[platform]} error={err(`site.social.${platform}`)}>
                {(p) => (
                  <Input {...p} type="url" placeholder="https://" value={v.site.social[platform] ?? ''}
                    onChange={(e) => {
                      const social = { ...v.site.social }
                      if (e.target.value.trim()) social[platform] = e.target.value.trim()
                      else delete social[platform]
                      site({ social })
                    }} />
                )}
              </FormField>
            ))}
          </div>
        </FormSection>

        <FormSection title={w.sectionAnnouncement} description={w.sectionAnnouncementHint}>
          <FormField label={w.announcementText} error={err('site.announcement.text')}>
            {(p) => (
              <Input {...p} maxLength={200} value={v.site.announcement?.text ?? ''}
                onChange={(e) => site({ announcement: e.target.value.trim() ? { text: e.target.value, tone: v.site.announcement?.tone ?? 'info' } : null })} />
            )}
          </FormField>
        </FormSection>

        <FormSection title={w.sectionSeo}>
          <FormField label={w.seoTitle} error={err('site.seo.title')}>
            {(p) => <Input {...p} maxLength={70} value={v.site.seo.title ?? ''} onChange={(e) => site({ seo: { ...v.site.seo, title: orNull(e.target.value) } })} />}
          </FormField>
          <FormField label={w.seoDescription} error={err('site.seo.description')}>
            {(p) => <Textarea {...p} maxLength={160} rows={2} value={v.site.seo.description ?? ''} onChange={(e) => site({ seo: { ...v.site.seo, description: orNull(e.target.value) } })} />}
          </FormField>
        </FormSection>

        <div className="sticky bottom-4 flex justify-end">
          <Button type="submit" variant="dark" size="lg" disabled={pending} className="shadow-xl">{pending ? m.common.saving : m.common.save}</Button>
        </div>
      </form>
    </Card>
  )
}
