'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { saveBrand } from '@/lib/site/actions'
import { FONT_OPTIONS, THEME_PRESETS, brandFromPreset, type Brand, type Palette } from '@/lib/branding/schema'
import { brandCssVars, contrastRatio, googleFontsUrl } from '@/lib/branding/css'
import { mediaUrl } from '@/lib/media'
import type { PreviewSample } from '@/lib/catalog/present'
import { useMessages } from '@/lib/i18n/provider'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { FormField, FormSection, Switch } from '@/components/ui/Form'
import { Select } from '@/components/ui/Select'
import { Alert } from '@/components/ui/Alert'
import { useToast } from '@/components/ui/Toast'
import { cx } from '@/components/ui/cx'
import { ImageUpload } from '@/components/dashboard/ImageUpload'

const COLOR_KEYS: (keyof Palette)[] = ['primary', 'secondary', 'background', 'surface', 'text', 'muted', 'border']

export function BrandEditor({ businessId, businessName, tagline, initial, sample }: {
  businessId: string
  businessName: string
  tagline: string | null
  initial: Brand
  /** The item card in the preview */
  sample: PreviewSample
}) {
  const m = useMessages()
  const w = m.website
  const toast = useToast()
  const router = useRouter()
  const [brand, setBrand] = useState<Brand>(initial)
  const [pending, start] = useTransition()
  const dirty = JSON.stringify(brand) !== JSON.stringify(initial)

  const colorLabels: Record<keyof Palette, string> = {
    primary: w.colorPrimary, secondary: w.colorSecondary, background: w.colorBackground, surface: w.colorSurface,
    text: w.colorText, muted: w.colorMuted, border: w.colorBorder,
  }
  const fontOptions = FONT_OPTIONS.map((f) => ({ value: f as string, label: f as string }))
  const set = (patch: Partial<Brand>) => setBrand((b) => ({ ...b, ...patch, presetId: patch.presetId ?? (patch.palette || patch.fonts ? undefined : b.presetId) }))
  const lowContrast = contrastRatio(brand.palette.text, brand.palette.background) < 4.5

  function save() {
    start(async () => {
      const result = await saveBrand({ businessId, brand })
      if (result.ok) {
        toast(m.common.saved)
        router.refresh()
      } else toast(m.errors[result.error], 'danger')
    })
  }

  return (
    <div className="grid gap-8 xl:grid-cols-[minmax(0,1fr)_380px]">
      <Card className="p-6 sm:p-8">
        <FormSection title={w.presets} description={w.presetsHint}>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {THEME_PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                aria-pressed={brand.presetId === p.id}
                onClick={() => setBrand((b) => ({ ...brandFromPreset(p), logo: b.logo, heroImage: b.heroImage, showLogoInHero: b.showLogoInHero }))}
                className={cx('overflow-hidden rounded-xl border text-left', brand.presetId === p.id ? 'ring-2 ring-primary' : 'border-border hover:border-muted/50')}
              >
                <span className="flex h-10" aria-hidden="true">
                  {[p.palette.primary, p.palette.secondary, p.palette.surface, p.palette.text].map((c) => (
                    <span key={c} className="flex-1" style={{ background: c }} />
                  ))}
                </span>
                <span className="block px-2.5 py-1.5 text-xs font-medium">{p.name}</span>
              </button>
            ))}
          </div>
        </FormSection>

        <FormSection title={w.logo} description={w.logoHint}>
          <div className="max-w-xs">
            <ImageUpload businessId={businessId} folder="brand" value={brand.logo} onChange={(logo) => set({ logo })} aspect="aspect-[3/2]" fit="contain" label={w.logo} />
          </div>
          <Switch checked={brand.showLogoInHero} onCheckedChange={(showLogoInHero) => set({ showLogoInHero })} label={w.showLogoInHero} />
        </FormSection>

        <FormSection title={w.heroImage} description={w.heroHint}>
          <ImageUpload businessId={businessId} folder="brand" value={brand.heroImage} onChange={(heroImage) => set({ heroImage })} label={w.heroImage} />
        </FormSection>

        <FormSection title={w.colors}>
          <div className="grid gap-4 sm:grid-cols-2">
            {COLOR_KEYS.map((key) => (
              <FormField key={key} label={colorLabels[key]}>
                {(p) => (
                  <span className="flex items-center gap-2">
                    <input
                      {...p}
                      type="color"
                      value={brand.palette[key]}
                      onChange={(e) => set({ palette: { ...brand.palette, [key]: e.target.value } })}
                      className="h-10 w-12 cursor-pointer rounded-lg border border-border bg-background p-1"
                    />
                    <code className="text-sm text-muted">{brand.palette[key]}</code>
                  </span>
                )}
              </FormField>
            ))}
          </div>
          {lowContrast && <Alert tone="warning">{w.contrastWarning}</Alert>}
        </FormSection>

        <FormSection title={w.fonts}>
          <div className="grid gap-4 sm:grid-cols-3">
            <FormField label={w.fontHeading}>{() => <Select aria-label={w.fontHeading} options={fontOptions} value={brand.fonts.heading} onChange={(heading) => set({ fonts: { ...brand.fonts, heading } })} />}</FormField>
            <FormField label={w.fontBody}>{() => <Select aria-label={w.fontBody} options={fontOptions} value={brand.fonts.body} onChange={(body) => set({ fonts: { ...brand.fonts, body } })} />}</FormField>
            <FormField label={w.fontBrand}>{() => <Select aria-label={w.fontBrand} options={fontOptions} value={brand.fonts.brand ?? brand.fonts.heading} onChange={(f) => set({ fonts: { ...brand.fonts, brand: f } })} />}</FormField>
          </div>
        </FormSection>

        <FormSection title={w.buttons}>
          <div className="flex flex-wrap gap-2">
            {(['rounded', 'soft', 'square'] as const).map((style) => (
              <button
                key={style}
                type="button"
                aria-pressed={brand.buttonStyle === style}
                onClick={() => set({ buttonStyle: style })}
                className={cx('border px-4 py-2 text-sm font-semibold', brand.buttonStyle === style ? 'border-primary bg-primary text-white' : 'border-border', { rounded: 'rounded-full', soft: 'rounded-xl', square: 'rounded' }[style])}
              >
                {{ rounded: w.buttonRounded, soft: w.buttonSoft, square: w.buttonSquare }[style]}
              </button>
            ))}
          </div>
        </FormSection>

        <div className="sticky bottom-4 mt-4 flex justify-end">
          <Button variant="dark" size="lg" onClick={save} disabled={!dirty || pending} className="shadow-xl">
            {pending ? m.common.saving : m.common.save}
          </Button>
        </div>
      </Card>

      <div className="xl:sticky xl:top-10 xl:self-start">
        <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted">{w.livePreview}</p>
        <BrandPreview brand={brand} name={businessName} tagline={tagline} bookLabel={m.site.book} sample={sample} />
      </div>
    </div>
  )
}

/** A miniature of the tenant home page, styled exactly as the real site (same CSS variables). */
function BrandPreview({ brand, name, tagline, bookLabel, sample }: { brand: Brand; name: string; tagline: string | null; bookLabel: string; sample: PreviewSample }) {
  const hero = mediaUrl(brand.heroImage)
  const logo = brand.showLogoInHero ? mediaUrl(brand.logo) : null
  return (
    <div style={brandCssVars(brand) as React.CSSProperties} className="overflow-hidden rounded-2xl border border-border bg-site-bg font-body text-site-text shadow-xl">
      <link rel="stylesheet" href={googleFontsUrl(brand)} />
      <div className="flex items-center justify-between border-b border-site-border px-4 py-3">
        <span className="font-brand text-lg font-bold text-brand">{name}</span>
        <span className="rounded-site bg-brand px-3 py-1 text-xs font-semibold text-brand-contrast">{bookLabel}</span>
      </div>
      <div className="relative flex h-44 flex-col items-center justify-center px-4 text-center">
        {hero ? (
          // eslint-disable-next-line @next/next/no-img-element -- preview
          <img src={hero} alt="" className="absolute inset-0 h-full w-full object-cover" />
        ) : (
          <div className="absolute inset-0 bg-brand" />
        )}
        <div className="absolute inset-0 bg-black/40" />
        <div className="relative text-white">
          {logo ? (
            // eslint-disable-next-line @next/next/no-img-element -- preview
            <img src={logo} alt="" className="mx-auto h-14 object-contain" />
          ) : (
            <p className="font-brand text-2xl font-bold">{name}</p>
          )}
          {tagline && <p className="mt-1 text-sm text-white/90">{tagline}</p>}
        </div>
      </div>
      <div className="bg-site-surface p-4">
        <p className="font-heading text-lg font-bold">{sample.name}</p>
        {sample.meta && <p className="text-sm text-site-muted">{sample.meta}</p>}
        {sample.action && <span className="mt-3 inline-block rounded-site bg-brand px-4 py-2 text-sm font-semibold text-brand-contrast">{sample.action}</span>}
      </div>
    </div>
  )
}
