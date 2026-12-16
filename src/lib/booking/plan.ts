/**
 * The appointment booking flow's decisions, as pure functions over database rows. The /book page
 * uses them to show providers and slots; the server runs them again from fresh rows right before
 * `create_booking`, never trusting what the browser sends. Tested in plan.test.ts.
 */
import type { CatalogItem } from '@/lib/catalog/schema'
import type { AppointmentAvailabilityInput, BusyInterval, WeeklyHoursRow } from '@/lib/availability/appointments'
import { localDateOf, type LocalDate } from '@/lib/time'
import { priceBooking, priceLine, validateSelections, type PricingSnapshot, type SelectionProblem, type Selections } from './pricing'
import { enabledManualMethods, type BookingSettings, type ManualMethod } from './settings'
import { initialStatus, type BookingStatus, type PaymentSnapshot } from './status'
import { cardChargeable } from '@/lib/payments/owed'

export interface StaffRow {
  id: string
  name: string
  photo: string | null
  bio: string | null
  color: string
  sort: number
  isActive: boolean
}

export interface StaffServiceRow {
  staffId: string
  itemId: string
  priceCents: number | null
  durationMin: number | null
}

export interface ScheduleRow {
  /** null = the business's own opening hours */
  staffId: string | null
  weekday: number
  start: string
  end: string
}

export interface TimeOffRow {
  staffId: string | null
  startsAt: string
  endsAt: string
}

export interface BookingBusyRow {
  /** The booking's id, so a booking being moved can leave itself out */
  id?: string
  staffId: string | null
  type: 'appointment' | 'preorder' | 'quote'
  status: BookingStatus
  /** start of blocked_range */
  blockedFrom: string | null
  /** exclusive end of blocked_range (the visit plus its buffer) */
  blockedTo: string | null
  holdExpiresAt: string | null
  localDate: string | null
}

export interface Provider extends StaffRow {
  override: { priceCents: number | null; durationMin: number | null } | null
}

/** Active staff who offer the item, in the business's order, with their price/duration override. */
export function providersFor(itemId: string, staff: StaffRow[], staffServices: StaffServiceRow[]): Provider[] {
  const offered = new Map(staffServices.filter((s) => s.itemId === itemId).map((s) => [s.staffId, s]))
  return staff
    .filter((s) => s.isActive && offered.has(s.id))
    .sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name))
    .map((s) => {
      const o = offered.get(s.id)!
      return { ...s, override: o.priceCents === null && o.durationMin === null ? null : { priceCents: o.priceCents, durationMin: o.durationMin } }
    })
}

/** The provider step shows only when the customer has a real choice. A solo business never sees it. */
export function shouldAskProvider(providers: Provider[]): boolean {
  return providers.length > 1
}

/** Can this item be booked online as an appointment right now? `hasProvider`: an active staff member offers it. */
export function isBookableAppointment(item: Pick<CatalogItem, 'bookingMode' | 'isActive' | 'archivedAt' | 'durationMin'>, hasProvider: boolean): boolean {
  return item.bookingMode === 'appointment' && item.isActive && item.archivedAt === null && item.durationMin !== null && hasProvider
}

/** Postgres tstzrange text ('["2027-03-09 17:00:00+00","2027-03-09 18:10:00+00")') to its bounds. */
export function parseTstzRange(value: string | null): { from: string; to: string } | null {
  if (!value) return null
  const m = /^[[(]"?([^",]+)"?,"?([^",)\]]+)"?[)\]]$/.exec(value.trim())
  if (!m) return null
  // Postgres prints '2027-03-09 17:00:00+00'; Date needs 'T' and a '+00:00' offset
  const toDate = (v: string) => new Date(v.replace(' ', 'T').replace(/([+-]\d{2})$/, '$1:00'))
  const from = toDate(m[1])
  const to = toDate(m[2])
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) return null
  return { from: from.toISOString(), to: to.toISOString() }
}

/** Does this booking still hold its time (and count toward the daily cap)? Mirrors create_booking. */
export function isHoldingTime(b: Pick<BookingBusyRow, 'status' | 'holdExpiresAt'>, now: Date): boolean {
  if (b.status === 'awaiting_payment') return b.holdExpiresAt !== null && new Date(b.holdExpiresAt).getTime() >= now.getTime()
  return b.status === 'pending' || b.status === 'confirmed'
}

/**
 * Counted toward the daily cap (completed visits included). Mirrors private.place_conflict, which
 * is what holds: the cap counts appointments only.
 */
function countsTowardCap(b: BookingBusyRow, now: Date): boolean {
  return b.type === 'appointment' && (isHoldingTime(b, now) || b.status === 'ready' || b.status === 'completed')
}

export interface AvailabilityContext {
  timezone: string
  now: Date
  from: LocalDate
  to: LocalDate
  settings: BookingSettings
  item: Pick<CatalogItem, 'id' | 'name' | 'priceCents' | 'priceType' | 'durationMin' | 'optionGroups' | 'quantityConstraints' | 'bufferAfterMin' | 'availableWeekdays' | 'leadTimeMin'>
  selections: Selections
  /** The providers to consider: all for "any", or just the chosen one */
  providers: Provider[]
  schedules: ScheduleRow[]
  timeOff: TimeOffRow[]
  bookings: BookingBusyRow[]
}

/** Turns database rows into the availability engine's input. */
export function buildAvailabilityInput(ctx: AvailabilityContext): AppointmentAvailabilityInput {
  return availabilityInput(ctx, {
    weekdays: ctx.item.availableWeekdays,
    leadTimeMin: ctx.item.leadTimeMin,
    bufferAfterMin: ctx.item.bufferAfterMin,
    durationFor: (p) => priceLine({ item: ctx.item, selections: ctx.selections, quantity: 1, staffOverride: p.override }).durationMin,
  })
}

/** A booking being moved, as it was booked */
export interface MovedBooking {
  id: string
  /** The visit's own length (ends_at − starts_at) */
  durationMin: number
  /** Its buffer after the visit (the end of blocked_range − ends_at) */
  bufferAfterMin: number
}

export interface RescheduleContext extends Omit<AvailabilityContext, 'item' | 'selections' | 'providers'> {
  booking: MovedBooking
  /** The service's day and notice rules today; null when the item is gone (no extra rules) */
  item: Pick<CatalogItem, 'availableWeekdays' | 'leadTimeMin'> | null
  /** Who can take it: the booking's own provider, or everyone offering the service ("any") */
  providers: Pick<Provider, 'id'>[]
}

/**
 * Where a booking can move to: the business's rules as in /book (notice, horizon, hours, time off,
 * the daily cap), for the visit as booked (its own length and buffer, not today's catalog, so the
 * price and visit stay what the customer agreed to), with its own time and its place in the
 * day's cap left out. create_booking's guards hold the same way: reschedule_booking checks the
 * cap (place_conflict, leaving the booking out) and the overlap constraint.
 */
export function rescheduleAvailabilityInput(ctx: RescheduleContext): AppointmentAvailabilityInput {
  return availabilityInput(
    { ...ctx, bookings: ctx.bookings.filter((b) => b.id !== ctx.booking.id) },
    { weekdays: ctx.item?.availableWeekdays ?? null, leadTimeMin: ctx.item?.leadTimeMin ?? null, bufferAfterMin: ctx.booking.bufferAfterMin, durationFor: () => ctx.booking.durationMin },
  )
}

/**
 * Who a moved booking can be with: its own provider while they're still active (they took it,
 * even if they stopped offering the service since), or anyone who offers the service now, when
 * that is someone else too. Each id list is in the business's order.
 */
export function moveProviders(opts: { staff: StaffRow[]; offering: Pick<Provider, 'id'>[]; staffId: string | null }): { own: StaffRow | null; anyone: string[] | null } {
  const own = opts.staff.find((s) => s.isActive && s.id === opts.staffId) ?? null
  const ids = opts.offering.map((p) => p.id)
  const others = ids.some((id) => id !== own?.id)
  return { own, anyone: others ? ids : null }
}

interface ServiceShape {
  weekdays: number[] | null
  leadTimeMin: number | null
  bufferAfterMin: number
  durationFor: (provider: Pick<Provider, 'id'> & Partial<Pick<Provider, 'override'>>) => number
}

function availabilityInput(
  ctx: Pick<AvailabilityContext, 'timezone' | 'now' | 'from' | 'to' | 'settings' | 'schedules' | 'timeOff' | 'bookings'> & { providers: (Pick<Provider, 'id'> & Partial<Pick<Provider, 'override'>>)[] },
  service: ServiceShape,
): AppointmentAvailabilityInput {
  const providerIds = new Set(ctx.providers.map((p) => p.id))
  const hours = (staffId: string | null): WeeklyHoursRow[] =>
    ctx.schedules.filter((s) => s.staffId === staffId).map((s) => ({ weekday: s.weekday, start: s.start.slice(0, 5), end: s.end.slice(0, 5) }))

  const busy: BusyInterval[] = []
  for (const t of ctx.timeOff) {
    if (t.staffId !== null && !providerIds.has(t.staffId)) continue
    busy.push({ staffId: t.staffId, start: new Date(t.startsAt), end: new Date(t.endsAt) })
  }
  const dailyCounts: Record<LocalDate, number> = {}
  for (const b of ctx.bookings) {
    if (countsTowardCap(b, ctx.now)) {
      const date = b.localDate ?? (b.blockedFrom ? localDateOf(new Date(b.blockedFrom), ctx.timezone) : null)
      if (date) dailyCounts[date] = (dailyCounts[date] ?? 0) + 1
    }
    if (!b.staffId || !providerIds.has(b.staffId) || !b.blockedFrom || !b.blockedTo || !isHoldingTime(b, ctx.now)) continue
    busy.push({ staffId: b.staffId, start: new Date(b.blockedFrom), end: new Date(b.blockedTo) })
  }

  return {
    timezone: ctx.timezone,
    now: ctx.now,
    from: ctx.from,
    to: ctx.to,
    rules: {
      slotIntervalMin: ctx.settings.slotIntervalMin,
      minNoticeMin: ctx.settings.minNoticeMin,
      maxDaysAhead: ctx.settings.maxDaysAhead,
      dailyCap: ctx.settings.dailyCap,
    },
    serviceWeekdays: service.weekdays,
    serviceLeadTimeMin: service.leadTimeMin,
    bufferAfterMin: service.bufferAfterMin,
    businessHours: hours(null),
    staff: ctx.providers.map((p) => ({ id: p.id, hours: hours(p.id), durationMin: service.durationFor(p) })),
    busy,
    dailyCounts,
  }
}

/**
 * "Any available": of the staff free at the chosen start (in the business's order), the one with
 * the fewest bookings holding time that day, so work spreads evenly. Ties keep the business's order.
 */
export function pickStaffForAny(freeStaffIds: string[], bookings: BookingBusyRow[], date: LocalDate, now: Date): string | null {
  if (freeStaffIds.length === 0) return null
  const load = new Map(freeStaffIds.map((id) => [id, 0]))
  for (const b of bookings) {
    if (b.staffId && load.has(b.staffId) && b.localDate === date && isHoldingTime(b, now)) load.set(b.staffId, load.get(b.staffId)! + 1)
  }
  let best = freeStaffIds[0]
  for (const id of freeStaffIds) if (load.get(id)! < load.get(best)!) best = id
  return best
}

/** How the deposit is collected: nothing to pay, by card now, by a manual method, or by the business later */
export const DEPOSIT_COLLECTIONS = ['none', 'card', 'manual', 'later'] as const
export type DepositCollection = (typeof DEPOSIT_COLLECTIONS)[number]
/** What a customer may pick when a deposit is due now */
export type DepositChoice = 'card' | 'manual'

export interface BookingPlan {
  pricing: PricingSnapshot
  requiresApproval: boolean
  status: BookingStatus
  deposit: {
    cents: number
    collection: DepositCollection
    methods: ManualMethod[]
    /** The ways the customer could pay now; two means the deposit step asks */
    options: DepositChoice[]
  }
  payment: PaymentSnapshot
}

export type PlanResult = { ok: true; plan: BookingPlan } | { ok: false; problems: SelectionProblem[] }

export interface PlanInput {
  item: Pick<CatalogItem, 'id' | 'name' | 'priceCents' | 'priceType' | 'durationMin' | 'optionGroups' | 'quantityConstraints' | 'approvalMode' | 'deposit'>
  selections: Selections
  provider: Pick<Provider, 'override'> | null
  settings: BookingSettings
  /** Card deposits work for this business (Stripe Connect ready and the account can take charges) */
  cardAvailable: boolean
  /** The customer's pick when both card and manual are offered */
  choice?: DepositChoice | null
}

/**
 * Prices the booking and decides its first status and how the deposit is collected:
 * - no deposit: confirmed, or pending when the item or business approves bookings by hand;
 * - card: awaiting_payment, holding the slot while the customer pays (src/lib/payments/hold.ts);
 * - manual methods (Zelle, Venmo, …): pending until the owner sees the deposit arrive;
 * - a deposit but no way to pay it online: pending, and the business collects it ("later").
 */
export function planBooking({ item, selections, provider, settings, cardAvailable, choice = null }: PlanInput): PlanResult {
  const problems = validateSelections(item.optionGroups, selections)
  if (problems.length > 0) return { ok: false, problems }

  const pricing = priceBooking([{ item, selections, quantity: 1, staffOverride: provider?.override ?? null }], item.deposit ?? settings.deposit)
  const approval = (item.approvalMode ?? settings.approval) === 'manual'
  return { ok: true, plan: { pricing, ...decideCollection({ depositCents: pricing.depositCents, approval, settings, cardAvailable, choice }) } }
}

/**
 * How a customer can pay a deposit of `depositCents` now: by card (Stripe ready, switched on, and
 * an amount Stripe can charge: cardChargeable) and/or manually.
 */
export function depositOptions(settings: BookingSettings, cardAvailable: boolean, depositCents: number): DepositChoice[] {
  const options: DepositChoice[] = []
  if (cardAvailable && settings.payments.card && cardChargeable(depositCents)) options.push('card')
  if (enabledManualMethods(settings).length > 0) options.push('manual')
  return options
}

/**
 * The first status and how the deposit is collected, shared by appointments and preorders.
 * `choice`: what the customer picked when both card and manual are offered; anything not offered
 * falls back to card first, then manual (the submit actions refuse a choice that isn't offered).
 * `afterQuote`: the price isn't final yet (an estimate order), so the deposit is asked for once
 * the business sets the final price ("later"), and the booking waits for the business.
 */
export function decideCollection({
  depositCents, approval, settings, cardAvailable, afterQuote = false, choice = null,
}: {
  depositCents: number
  approval: boolean
  settings: BookingSettings
  cardAvailable: boolean
  afterQuote?: boolean
  choice?: DepositChoice | null
}): Omit<BookingPlan, 'pricing'> {
  const methods = enabledManualMethods(settings)
  const options = depositOptions(settings, cardAvailable, depositCents)

  let collection: DepositCollection = 'none'
  if (afterQuote) collection = depositCents > 0 ? 'later' : 'none'
  else if (depositCents > 0) collection = choice && options.includes(choice) ? choice : (options[0] ?? 'later')

  const status: BookingStatus =
    afterQuote ? 'pending'
    : collection === 'none' ? initialStatus({ holdForPayment: false, requiresApproval: approval })
    : collection === 'card' ? initialStatus({ holdForPayment: true, requiresApproval: approval })
    : 'pending'

  return {
    requiresApproval: approval || afterQuote || collection === 'manual' || collection === 'later',
    status,
    deposit: {
      cents: depositCents,
      collection,
      methods: collection === 'manual' ? methods : [],
      options: depositCents > 0 && !afterQuote ? options : [],
    },
    payment: {
      method: collection === 'card' ? 'card' : null,
      depositCents,
      depositStatus: depositCents > 0 ? 'awaiting' : 'not_required',
      paidCents: 0,
      // Where a paid deposit takes the booking: a card hold right away, a deposit paid later by card
      // (record_card_payment). Estimates have no answer yet: the business confirms them with the price.
      ...(depositCents > 0 && !afterQuote ? { statusAfterPayment: approval ? 'pending' : 'confirmed' } : {}),
    },
  }
}

const REFERENCE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

/** A short booking code customers can read over the phone (no 0/O, 1/I). `random` returns 0..1. */
export function bookingReference(random: () => number = Math.random, length = 6): string {
  let out = ''
  for (let i = 0; i < length; i++) out += REFERENCE_ALPHABET[Math.floor(random() * REFERENCE_ALPHABET.length) % REFERENCE_ALPHABET.length]
  return out
}
