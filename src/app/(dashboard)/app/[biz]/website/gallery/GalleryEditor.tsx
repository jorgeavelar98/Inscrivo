'use client'

import { useRef } from 'react'
import { SITE_LIMITS, type SiteContent } from '@/lib/site/schema'
import { orNull } from '@/lib/strings'
import { mediaUrl } from '@/lib/media'
import { useMessages } from '@/lib/i18n/provider'
import { fmt } from '@/lib/i18n/locale'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Field'
import { FormField, FormSection, Switch } from '@/components/ui/Form'
import { Icon } from '@/components/ui/Icon'
import { ImageUpload, useMediaUpload } from '@/components/dashboard/ImageUpload'
import { ListEditor } from '@/components/dashboard/ListEditor'
import { SectionsForm } from '../SectionsForm'

type Photo = SiteContent['gallery'][number]
type Pair = SiteContent['beforeAfter'][number]
type Values = Pick<SiteContent, 'gallery' | 'galleryShowsCatalogPhotos' | 'beforeAfter'>

const MAX_PHOTOS = SITE_LIMITS.gallery
const MAX_PAIRS = SITE_LIMITS.beforeAfter

/** Website → Gallery: the site's own photos (several uploads at once), and before/after pairs. */
export function GalleryEditor({ businessId, initial }: { businessId: string; initial: Values }) {
  const m = useMessages()
  const w = m.website
  const input = useRef<HTMLInputElement>(null)
  const { upload, busy, error } = useMediaUpload(businessId, 'gallery')

  return (
    <SectionsForm businessId={businessId} initial={initial} previewPage="/gallery">
      {({ values, set, setWith, listChange, err }) => {
        async function addPhotos(files: File[]) {
          const room = MAX_PHOTOS - values.gallery.length
          await Promise.all(
            files.slice(0, Math.max(0, room)).map(async (file) => {
              const path = await upload(file)
              if (path) setWith((v) => ({ gallery: v.gallery.length < MAX_PHOTOS ? [...v.gallery, { path, caption: null }] : v.gallery }))
            }),
          )
        }

        return (
          <>
            <FormSection title={w.galleryTitle} description={w.galleryHint}>
              <ListEditor<Photo>
                items={values.gallery}
                onChange={listChange('gallery')}
                layout="grid"
                itemLabel={(p, i) => p.caption?.trim() || fmt(w.photoN, { n: i + 1 })}
                max={MAX_PHOTOS}
                empty={w.noGalleryPhotos}
                renderItem={(p, update, i) => (
                  <div className="flex flex-col gap-3">
                    <div className="aspect-[4/3] overflow-hidden rounded-xl bg-surface">
                      {/* eslint-disable-next-line @next/next/no-img-element -- owner uploads; previews only */}
                      <img src={mediaUrl(p.path) ?? ''} alt="" loading="lazy" className="h-full w-full object-cover" />
                    </div>
                    <FormField label={w.caption} error={err(`gallery.${i}.caption`)}>
                      {(f) => <Input {...f} size="sm" maxLength={200} value={p.caption ?? ''} onChange={(e) => update({ caption: orNull(e.target.value) })} />}
                    </FormField>
                  </div>
                )}
                footer={
                  <>
                    <Button size="sm" variant="secondary" onClick={() => input.current?.click()} disabled={busy || values.gallery.length >= MAX_PHOTOS}>
                      <Icon name="upload" className="h-4 w-4" />
                      {busy ? m.common.uploading : w.addPhotos}
                    </Button>
                    <input
                      ref={input}
                      type="file"
                      accept="image/*"
                      multiple
                      className="sr-only"
                      aria-label={w.addPhotos}
                      onChange={(e) => {
                        const files = Array.from(e.target.files ?? [])
                        e.target.value = ''
                        if (files.length) void addPhotos(files)
                      }}
                    />
                    {error && <span className="text-xs font-medium text-danger">{error}</span>}
                  </>
                }
              />
              <Switch
                checked={values.galleryShowsCatalogPhotos}
                onCheckedChange={(galleryShowsCatalogPhotos) => set({ galleryShowsCatalogPhotos })}
                label={w.galleryCatalog}
                description={w.galleryCatalogHint}
              />
            </FormSection>

            <FormSection title={w.beforeAfterTitle} description={w.beforeAfterHint}>
              <ListEditor<Pair>
                items={values.beforeAfter}
                onChange={listChange('beforeAfter')}
                itemLabel={(p, i) => p.caption?.trim() || fmt(w.pairN, { n: i + 1 })}
                newItem={() => ({ before: '', after: '', caption: null })}
                addLabel={w.addPair}
                max={MAX_PAIRS}
                empty={w.noPairs}
                renderItem={(p, update, i) => (
                  <div className="flex flex-col gap-4">
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <p className="mb-1.5 text-sm font-semibold">{w.before}</p>
                        <ImageUpload businessId={businessId} folder="gallery" aspect="aspect-[4/3]" label={`${w.before} · ${fmt(w.pairN, { n: i + 1 })}`}
                          value={p.before || null} onChange={(path) => update({ before: path ?? '' })} />
                      </div>
                      <div>
                        <p className="mb-1.5 text-sm font-semibold">{w.after}</p>
                        <ImageUpload businessId={businessId} folder="gallery" aspect="aspect-[4/3]" label={`${w.after} · ${fmt(w.pairN, { n: i + 1 })}`}
                          value={p.after || null} onChange={(path) => update({ after: path ?? '' })} />
                      </div>
                    </div>
                    <FormField label={w.caption} error={err(`beforeAfter.${i}.caption`)}>
                      {(f) => <Input {...f} maxLength={200} value={p.caption ?? ''} onChange={(e) => update({ caption: orNull(e.target.value) })} />}
                    </FormField>
                  </div>
                )}
              />
            </FormSection>
          </>
        )
      }}
    </SectionsForm>
  )
}
