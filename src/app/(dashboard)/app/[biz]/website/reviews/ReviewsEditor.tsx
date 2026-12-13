'use client'

import { RATING_PLATFORMS, RATING_PLATFORM_LABELS, SITE_LIMITS, type SiteContent } from '@/lib/site/schema'
import { orNull } from '@/lib/strings'
import { useMessages } from '@/lib/i18n/provider'
import { fmt } from '@/lib/i18n/locale'
import { Input } from '@/components/ui/Field'
import { FormField, FormSection, Textarea } from '@/components/ui/Form'
import { Select } from '@/components/ui/Select'
import { ListEditor } from '@/components/dashboard/ListEditor'
import { SectionsForm } from '../SectionsForm'

type Review = SiteContent['reviews'][number]
type Rating = SiteContent['ratings'][number]
type Values = Pick<SiteContent, 'reviews' | 'ratings'>

const SOURCES = ['Google', 'Yelp', 'TripAdvisor', 'Other'] as const
/** A number input's value, or null while it's empty or not a number. */
const numberOrNull = (v: string) => (v.trim() === '' || Number.isNaN(Number(v)) ? null : Number(v))

/** Website → Reviews: testimonials (entered by hand) and overall ratings on review sites. */
export function ReviewsEditor({ businessId, initial }: { businessId: string; initial: Values }) {
  const m = useMessages()
  const w = m.website
  const sourceOptions = SOURCES.map((s) => ({ value: s, label: s === 'Other' ? w.sourceOther : s }))
  const starOptions = ['5', '4', '3', '2', '1'].map((n) => ({ value: n, label: fmt(w.starsN, { n }) }))

  return (
    <SectionsForm businessId={businessId} initial={initial} previewPage="/">
      {({ values, listChange, err }) => (
        <>
          <FormSection title={w.reviewsTitle} description={w.reviewsHint}>
            <ListEditor<Review>
              items={values.reviews}
              onChange={listChange('reviews')}
              itemLabel={(r, i) => r.author.trim() || fmt(w.reviewN, { n: i + 1 })}
              newItem={() => ({ author: '', rating: 5, text: '', source: 'Google', date: '', url: null })}
              addLabel={w.addReview}
              max={SITE_LIMITS.reviews}
              empty={w.noReviews}
              renderItem={(r, update, i) => (
                <div className="grid gap-4 sm:grid-cols-2">
                  <FormField label={w.reviewAuthor} required error={err(`reviews.${i}.author`)}>
                    {(p) => <Input {...p} maxLength={80} value={r.author} onChange={(e) => update({ author: e.target.value })} />}
                  </FormField>
                  <FormField label={w.reviewRating}>
                    {() => <Select aria-label={w.reviewRating} options={starOptions} value={String(Math.round(r.rating))} onChange={(v) => update({ rating: Number(v) })} />}
                  </FormField>
                  <FormField label={w.reviewText} error={err(`reviews.${i}.text`)} className="sm:col-span-2">
                    {(p) => <Textarea {...p} rows={3} maxLength={2000} value={r.text} onChange={(e) => update({ text: e.target.value })} />}
                  </FormField>
                  <FormField label={w.reviewSource}>
                    {() => <Select aria-label={w.reviewSource} options={sourceOptions} value={r.source} onChange={(source) => update({ source })} />}
                  </FormField>
                  <FormField label={w.reviewDate} hint={w.reviewDateHint} error={err(`reviews.${i}.date`)}>
                    {(p) => <Input {...p} maxLength={40} value={r.date} onChange={(e) => update({ date: e.target.value })} />}
                  </FormField>
                  <FormField label={w.reviewUrl} error={err(`reviews.${i}.url`)} className="sm:col-span-2">
                    {(p) => <Input {...p} type="url" placeholder="https://" value={r.url ?? ''} onChange={(e) => update({ url: orNull(e.target.value.trim()) })} />}
                  </FormField>
                </div>
              )}
            />
          </FormSection>

          <FormSection title={w.ratingsTitle} description={w.ratingsHint}>
            <ListEditor<Rating>
              items={values.ratings}
              onChange={listChange('ratings')}
              itemLabel={(r) => RATING_PLATFORM_LABELS[r.platform]}
              newItem={() => ({ platform: RATING_PLATFORMS.find((p) => !values.ratings.some((r) => r.platform === p)) ?? 'google', rating: 5, reviewCount: 0, url: null })}
              addLabel={w.addRating}
              max={SITE_LIMITS.ratings}
              empty={w.noRatings}
              renderItem={(r, update, i) => (
                <div className="grid gap-4 sm:grid-cols-3">
                  <FormField label={w.ratingPlatform}>
                    {() => (
                      <Select
                        aria-label={w.ratingPlatform}
                        // Platforms another row already uses are left out: one rating per platform
                        options={RATING_PLATFORMS.filter((p) => p === r.platform || !values.ratings.some((o) => o.platform === p)).map((p) => ({ value: p, label: RATING_PLATFORM_LABELS[p] }))}
                        value={r.platform}
                        onChange={(platform) => update({ platform })}
                      />
                    )}
                  </FormField>
                  <FormField label={w.ratingScore} error={err(`ratings.${i}.rating`)}>
                    {(p) => (
                      <Input {...p} type="number" inputMode="decimal" min={0} max={5} step={0.1} value={Number.isNaN(r.rating) ? '' : r.rating}
                        onChange={(e) => update({ rating: numberOrNull(e.target.value) ?? Number.NaN })} />
                    )}
                  </FormField>
                  <FormField label={w.ratingCount} error={err(`ratings.${i}.reviewCount`)}>
                    {(p) => (
                      <Input {...p} type="number" inputMode="numeric" min={0} step={1} value={Number.isNaN(r.reviewCount) ? '' : r.reviewCount}
                        onChange={(e) => update({ reviewCount: numberOrNull(e.target.value) ?? Number.NaN })} />
                    )}
                  </FormField>
                  <FormField label={w.ratingUrl} error={err(`ratings.${i}.url`)} className="sm:col-span-3">
                    {(p) => <Input {...p} type="url" placeholder="https://" value={r.url ?? ''} onChange={(e) => update({ url: orNull(e.target.value.trim()) })} />}
                  </FormField>
                </div>
              )}
            />
          </FormSection>
        </>
      )}
    </SectionsForm>
  )
}
