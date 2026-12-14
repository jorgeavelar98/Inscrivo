'use client'

import { NavLink } from '@/components/ui/navigation'
import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { useMessages } from '@/lib/i18n/provider'
import { fmt } from '@/lib/i18n/locale'
import { saveItem, saveTemplate } from '@/lib/catalog/actions'
import { fieldErrorsUnder } from '@/lib/actions'
import { BOOKING_MODES, PRICE_TYPES, type BookingMode, type CatalogCategory, type ItemInput, type OptionGroup, type OptionGroupTemplate, type PriceType, type ServiceDetails } from '@/lib/catalog/schema'
import type { StaffOption } from '@/lib/catalog/data'
import { Alert } from '@/components/ui/Alert'
import { Button, buttonClasses } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Input } from '@/components/ui/Field'
import { Checkbox, FormField, FormSection, Switch, Textarea } from '@/components/ui/Form'
import { Icon } from '@/components/ui/Icon'
import { MoneyInput } from '@/components/ui/MoneyInput'
import { Select } from '@/components/ui/Select'
import { useToast } from '@/components/ui/Toast'
import { OptionGroupsEditor } from '@/components/dashboard/catalog/OptionGroupsEditor'
import { CustomFieldsEditor } from '@/components/dashboard/catalog/CustomFieldsEditor'
import { PhotosEditor } from '@/components/dashboard/catalog/PhotosEditor'
import { SaveBar } from '@/components/dashboard/SaveBar'
import type { FieldErrors } from '@/components/dashboard/catalog/OptionGroupFields'

const MAX_PHOTOS = 6
const intOrNull = (text: string) => (text.trim() === '' ? null : Math.max(0, Math.round(Number(text)) || 0))

/**
 * Create or edit one catalog item. A full page rather than a dialog: owners edit from their phones,
 * and items with options and questions are long. Sections only show when they apply to the chosen
 * booking mode (durations for appointments, quantity for preorders, …).
 */
export function ItemEditor({
  businessId,
  slug,
  itemId,
  initial,
  categories,
  templates: initialTemplates,
  staff,
}: {
  businessId: string
  slug: string
  itemId: string | null
  initial: ItemInput
  categories: CatalogCategory[]
  templates: OptionGroupTemplate[]
  staff: StaffOption[]
}) {
  const m = useMessages()
  const c = m.catalog
  const toast = useToast()
  const router = useRouter()
  const [v, setV] = useState<ItemInput>(initial)
  const [templates, setTemplates] = useState(initialTemplates)
  const [errors, setErrors] = useState<FieldErrors>({})
  const [pending, start] = useTransition()
  const back = `/${slug}/catalog`

  const set = (patch: Partial<ItemInput>) => setV((x) => ({ ...x, ...patch }))
  // An entry's error (details.included.3) shows on its list's field when that field has none of its own
  const err = (key: string) => errors[key] ?? Object.entries(errors).find(([k]) => k.startsWith(`${key}.`))?.[1]
  const isAppointment = v.bookingMode === 'appointment'
  const isPreorder = v.bookingMode === 'preorder'
  const takesOrders = v.bookingMode !== 'display_only'
  const priced = v.priceType === 'fixed' || v.priceType === 'starting_at'
  const activeStaff = staff.filter((s) => s.isActive || v.staffIds.includes(s.id))
  // Services get the details step open; for menu items it waits behind a button
  const [detailsOpen, setDetailsOpen] = useState(false)
  const showDetails = detailsOpen || v.details !== null || v.kind === 'service' || isAppointment

  function save(e: React.FormEvent) {
    e.preventDefault()
    setErrors({})
    start(async () => {
      const result = await saveItem({ businessId, itemId, item: v })
      if (result.ok) {
        toast(itemId ? m.common.saved : c.created)
        router.push(back)
        router.refresh()
      } else {
        setErrors(fieldErrorsUnder(result.fieldErrors, 'item'))
        toast(m.errors[result.error], 'danger')
        window.scrollTo({ top: 0, behavior: 'smooth' })
      }
    })
  }

  function storeTemplate(group: OptionGroup) {
    start(async () => {
      const result = await saveTemplate({ businessId, templateId: null, definition: group })
      if (result.ok) {
        setTemplates((list) => [...list, { id: result.data.id, categoryId: null, definition: group, sort: list.length }])
        toast(c.templateSaved)
      } else {
        toast(m.errors[result.error], 'danger')
      }
    })
  }

  return (
    <form onSubmit={save} noValidate>
      <div className="mb-6">
        <NavLink href={back} className="inline-flex items-center gap-1.5 text-sm font-semibold text-muted hover:text-primary">
          <Icon name="arrowLeft" className="h-4 w-4" />
          {c.backToCatalog}
        </NavLink>
        <h1 className="mt-2 text-3xl font-extrabold tracking-tight text-primary">{itemId ? c.editItem : c.newItem}</h1>
      </div>

      {Object.keys(errors).length > 0 && <Alert tone="danger" className="mb-6">{m.errors.invalid}</Alert>}

      <Card className="p-5 sm:p-8">
        <FormSection title={c.sectionBasics} description={c.sectionBasicsHint}>
          <FormField label={c.name} required error={err('name')}>
            {(p) => <Input {...p} maxLength={200} placeholder={c.namePlaceholder} value={v.name} onChange={(e) => set({ name: e.target.value })} />}
          </FormField>
          <div className="flex flex-col gap-1.5">
            <span className="text-sm font-semibold text-foreground">{c.category}</span>
            <Select
              aria-label={c.category}
              value={v.categoryId ?? ''}
              onChange={(id) => set({ categoryId: id || null })}
              options={[{ value: '', label: c.noCategory }, ...categories.map((cat) => ({ value: cat.id, label: cat.name }))]}
            />
          </div>
          <FormField label={c.itemDescription} error={err('description')}>
            {(p) => <Textarea {...p} rows={4} maxLength={4000} value={v.description ?? ''} onChange={(e) => set({ description: e.target.value || null })} />}
          </FormField>
          <div className="flex flex-col gap-1.5">
            <span className="text-sm font-semibold text-foreground">{c.photos}</span>
            <p className="-mt-1 text-xs text-muted">{fmt(c.photosHint, { n: MAX_PHOTOS })}</p>
            <PhotosEditor businessId={businessId} photos={v.photos} onChange={(photos) => set({ photos })} max={MAX_PHOTOS} />
          </div>
        </FormSection>

        <FormSection title={c.sectionBooking} description={c.sectionBookingHint}>
          <div className="flex flex-col gap-1.5">
            <span className="text-sm font-semibold text-foreground">{c.bookingMode}</span>
            <Select<BookingMode>
              aria-label={c.bookingMode}
              value={v.bookingMode}
              onChange={(bookingMode) => set({ bookingMode, durationMin: bookingMode === 'appointment' ? (v.durationMin ?? 60) : v.durationMin })}
              options={BOOKING_MODES.map((mode) => ({ value: mode, label: c.bookingModes[mode] }))}
            />
          </div>
          {v.bookingMode !== 'preorder' && (
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField label={isAppointment ? c.duration : c.durationOptional} hint={isAppointment ? c.durationHint : undefined} required={isAppointment} error={err('durationMin')}>
                {(p) => (
                  <Input {...p} type="number" inputMode="numeric" min={5} max={1440} step={5} value={v.durationMin ?? ''}
                    onChange={(e) => set({ durationMin: intOrNull(e.target.value) })} />
                )}
              </FormField>
              {isAppointment && (
                <FormField label={c.buffer} hint={c.bufferHint} error={err('bufferAfterMin')}>
                  {(p) => (
                    <Input {...p} type="number" inputMode="numeric" min={0} max={480} step={5} value={v.bufferAfterMin || ''} placeholder="0"
                      onChange={(e) => set({ bufferAfterMin: intOrNull(e.target.value) ?? 0 })} />
                  )}
                </FormField>
              )}
            </div>
          )}
          {isAppointment && activeStaff.length > 1 && (
            <fieldset className="flex flex-col gap-2">
              <legend className="text-sm font-semibold text-foreground">{c.staff}</legend>
              <p className="text-xs text-muted">{c.staffHint}</p>
              {activeStaff.map((s) => (
                <Checkbox
                  key={s.id}
                  label={s.name}
                  checked={v.staffIds.includes(s.id)}
                  onChange={(e) => set({ staffIds: e.target.checked ? [...v.staffIds, s.id] : v.staffIds.filter((id) => id !== s.id) })}
                />
              ))}
            </fieldset>
          )}
        </FormSection>

        <FormSection title={c.sectionPricing} description={c.sectionPricingHint}>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <span className="text-sm font-semibold text-foreground">{c.priceType}</span>
              <Select<PriceType>
                aria-label={c.priceType}
                value={v.priceType}
                onChange={(priceType) => set({ priceType })}
                options={PRICE_TYPES.map((t) => ({ value: t, label: c.priceTypes[t] }))}
              />
            </div>
            {priced && (
              <FormField label={c.price} required error={err('priceCents')}>
                {(p) => <MoneyInput {...p} value={v.priceCents} onChange={(priceCents) => set({ priceCents })} invalid={Boolean(err('priceCents'))} />}
              </FormField>
            )}
          </div>
        </FormSection>

        {takesOrders && (
          <FormSection title={c.sectionOptions} description={c.sectionOptionsHint}>
            <OptionGroupsEditor
              groups={v.optionGroups}
              onChange={(optionGroups) => set({ optionGroups })}
              showDuration={isAppointment}
              templates={templates}
              onSaveTemplate={storeTemplate}
              errors={errors}
            />
          </FormSection>
        )}

        {takesOrders && (
          <FormSection title={c.sectionQuestions} description={c.sectionQuestionsHint}>
            <CustomFieldsEditor fields={v.customFields} onChange={(customFields) => set({ customFields })} errors={errors} />
          </FormSection>
        )}

        {isPreorder && (
          <FormSection title={c.sectionQuantity} description={c.sectionQuantityHint}>
            <div className="grid grid-cols-3 gap-3">
              <FormField label={c.minQty} error={err('quantityConstraints.min')}>
                {(p) => (
                  <Input {...p} type="number" inputMode="numeric" min={1} value={v.quantityConstraints.min}
                    onChange={(e) => set({ quantityConstraints: { ...v.quantityConstraints, min: Math.max(1, intOrNull(e.target.value) ?? 1) } })} />
                )}
              </FormField>
              <FormField label={c.maxQty} error={err('quantityConstraints.max')}>
                {(p) => (
                  <Input {...p} type="number" inputMode="numeric" min={1} placeholder={c.maxQtyPlaceholder} value={v.quantityConstraints.max ?? ''}
                    onChange={(e) => set({ quantityConstraints: { ...v.quantityConstraints, max: intOrNull(e.target.value) || null } })} />
                )}
              </FormField>
              <FormField label={c.stepQty} error={err('quantityConstraints.increment')}>
                {(p) => (
                  <Input {...p} type="number" inputMode="numeric" min={1} value={v.quantityConstraints.increment}
                    onChange={(e) => set({ quantityConstraints: { ...v.quantityConstraints, increment: Math.max(1, intOrNull(e.target.value) ?? 1) } })} />
                )}
              </FormField>
            </div>
          </FormSection>
        )}

        <FormSection title={c.sectionDetails} description={c.sectionDetailsHint}>
          {showDetails ? (
            <DetailsFields details={v.details ?? EMPTY_DETAILS} onChange={(patch) => setV((x) => ({ ...x, details: { ...(x.details ?? EMPTY_DETAILS), ...patch } }))} err={err} />
          ) : (
            <div>
              <Button variant="secondary" size="sm" onClick={() => setDetailsOpen(true)}>
                <Icon name="plus" className="h-4 w-4" />
                {c.showDetails}
              </Button>
            </div>
          )}
        </FormSection>

        <FormSection title={c.sectionVisibility}>
          <Switch checked={v.isActive} onCheckedChange={(isActive) => set({ isActive })} label={c.active} description={c.activeHint} />
          <Switch checked={v.isVisible} onCheckedChange={(isVisible) => set({ isVisible })} label={c.visible} description={c.visibleHint} disabled={!v.isActive} />
          <Switch checked={v.featured} onCheckedChange={(featured) => set({ featured })} label={c.featured} description={c.featuredHint} />
        </FormSection>
      </Card>

      <SaveBar pending={pending}>
        <NavLink href={back} className={buttonClasses({ variant: 'secondary', size: 'lg' }) + ' shadow-xl'}>{m.common.cancel}</NavLink>
      </SaveBar>
    </form>
  )
}

const EMPTY_DETAILS: ServiceDetails = { overview: null, options: [], included: [], notIncluded: [], audience: null, timeframe: null, process: [] }
const MAX_DETAIL_LINES = 30

/** Long-form details. Lists are edited one entry per line; blank lines are dropped on save. */
function DetailsFields({ details, onChange, err }: { details: ServiceDetails; onChange: (patch: Partial<ServiceDetails>) => void; err: (key: string) => string[] | undefined }) {
  const c = useMessages().catalog
  const list = (key: 'options' | 'included' | 'notIncluded' | 'process', label: string, hint: string) => (
    <FormField label={label} hint={hint} error={err(`details.${key}`)}>
      {(p) => (
        <Textarea
          {...p}
          rows={4}
          value={details[key].join('\n')}
          onChange={(e) => onChange({ [key]: e.target.value.split('\n').slice(0, key === 'process' ? 20 : MAX_DETAIL_LINES) })}
        />
      )}
    </FormField>
  )
  return (
    <>
      <FormField label={c.detailsOverview} hint={c.detailsOverviewHint} error={err('details.overview')}>
        {(p) => <Textarea {...p} rows={5} maxLength={5000} value={details.overview ?? ''} onChange={(e) => onChange({ overview: e.target.value || null })} />}
      </FormField>
      {list('included', c.detailsIncluded, c.onePerLine)}
      {list('notIncluded', c.detailsNotIncluded, c.onePerLine)}
      {list('process', c.detailsProcess, c.detailsProcessHint)}
      {list('options', c.detailsOptions, c.detailsOptionsHint)}
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField label={c.detailsAudience} error={err('details.audience')}>
          {(p) => <Input {...p} maxLength={500} value={details.audience ?? ''} onChange={(e) => onChange({ audience: e.target.value || null })} />}
        </FormField>
        <FormField label={c.detailsTimeframe} error={err('details.timeframe')}>
          {(p) => <Input {...p} maxLength={200} placeholder={c.detailsTimeframePlaceholder} value={details.timeframe ?? ''} onChange={(e) => onChange({ timeframe: e.target.value || null })} />}
        </FormField>
      </div>
    </>
  )
}
