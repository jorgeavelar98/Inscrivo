/**
 * Booking rules for a business (businesses.booking_settings). Defaults fill anything unset, so a
 * new business can take bookings immediately.
 */
import { z } from 'zod'

export const MANUAL_METHODS = ['zelle', 'venmo', 'cashapp', 'cash'] as const
export type ManualMethod = (typeof MANUAL_METHODS)[number]
export const METHOD_LABELS: Record<ManualMethod | 'card', string> = {
  card: 'Card',
  zelle: 'Zelle',
  venmo: 'Venmo',
  cashapp: 'Cash App',
  cash: 'Cash',
}

export const depositRuleSchema = z.object({
  type: z.enum(['none', 'fixed', 'percent', 'full']),
  /** cents for fixed, 1-100 for percent */
  value: z.number().min(0).default(0),
})
export type DepositRule = z.infer<typeof depositRuleSchema>

/**
 * What a customer gets back when they cancel a card deposit before the cancellation window
 * (src/lib/payments/refunds.ts). After the window nothing is refunded automatically; the business
 * can still refund any amount by hand.
 */
export const depositRefundSchema = z.object({
  allowed: z.boolean().default(true),
  amount: z.enum(['full', 'percent', 'fixed']).default('full'),
  /** 1-100 for percent, cents for fixed */
  value: z.number().int().min(0).default(0),
})
export type DepositRefundRule = z.infer<typeof depositRefundSchema>

export const policySchema = z.object({
  key: z.string().max(60),
  title: z.string().min(1).max(100),
  body: z.string().min(1).max(2000),
})
export type Policy = z.infer<typeof policySchema>

const manualMethodSchema = z.object({
  enabled: z.boolean().default(false),
  handle: z.string().max(120).default(''),
  instructions: z.string().max(500).default(''),
})

export const bookingSettingsSchema = z.object({
  slotIntervalMin: z.number().int().min(5).max(240).default(15),
  minNoticeMin: z.number().int().min(0).max(60 * 24 * 60).default(120),
  maxDaysAhead: z.number().int().min(1).max(365).default(60),
  dailyCap: z.number().int().min(1).max(500).nullable().default(null),
  approval: z.enum(['auto', 'manual']).default('auto'),
  /** Customers can cancel or reschedule until this many hours before the start */
  cancellationWindowHours: z.number().int().min(0).max(24 * 30).default(24),
  allowCustomerReschedule: z.boolean().default(true),
  /**
   * A customer canceling a confirmed booking after the window: blocked (they contact the
   * business), or allowed with nothing refunded automatically (refundOnCancel)
   */
  lateCancel: z.enum(['block', 'allow']).default('block'),
  /**
   * A request the business hasn't answered yet: withdrawn any time before it starts with its card
   * deposit refunded in full, or under the same window and refund rule as a confirmed booking
   */
  requestWithdraw: z.enum(['anytime', 'window']).default('anytime'),
  policies: z.array(policySchema).max(20).default([]),
  /** Hours before the start to send reminders */
  reminderHoursBefore: z.array(z.number().int().min(1).max(24 * 7)).max(3).default([24]),
  deposit: depositRuleSchema.default({ type: 'none', value: 0 }),
  depositRefund: depositRefundSchema.default({ allowed: true, amount: 'full', value: 0 }),
  /** How long an unpaid slot stays held */
  holdMinutes: z.number().int().min(5).max(60).default(15),
  /** Pickup preorders: default lead time */
  preorderLeadTimeMin: z.number().int().min(0).max(60 * 24 * 30).default(48 * 60),
  /** Pickup preorders: how many days ahead customers can choose a pickup */
  preorderMaxDaysAhead: z.number().int().min(1).max(365).default(60),
  payments: z
    .object({
      card: z.boolean().default(false),
      zelle: manualMethodSchema.default({ enabled: false, handle: '', instructions: '' }),
      venmo: manualMethodSchema.default({ enabled: false, handle: '', instructions: '' }),
      cashapp: manualMethodSchema.default({ enabled: false, handle: '', instructions: '' }),
      cash: manualMethodSchema.default({ enabled: false, handle: '', instructions: '' }),
    })
    .default({
      card: false,
      zelle: { enabled: false, handle: '', instructions: '' },
      venmo: { enabled: false, handle: '', instructions: '' },
      cashapp: { enabled: false, handle: '', instructions: '' },
      cash: { enabled: false, handle: '', instructions: '' },
    }),
  /** Email the business when a booking comes in */
  notifyOwnerEmail: z.string().email().nullable().default(null),
})
export type BookingSettings = z.infer<typeof bookingSettingsSchema>

export function parseBookingSettings(value: unknown): BookingSettings {
  const parsed = bookingSettingsSchema.safeParse(value ?? {})
  return parsed.success ? parsed.data : bookingSettingsSchema.parse({})
}

export function enabledManualMethods(settings: BookingSettings): ManualMethod[] {
  return MANUAL_METHODS.filter((m) => settings.payments[m].enabled)
}

/** Policy presets for the settings editor (from Preordy, generalized beyond food). */
export const POLICY_PRESETS: Policy[] = [
  { key: 'deposit_non_refundable', title: 'Non-refundable deposit', body: 'A deposit is required to secure your booking and is non-refundable.' },
  { key: 'deposit_applied', title: 'Deposit applied to total', body: 'Your deposit is applied toward the total cost of your booking.' },
  { key: 'cancellation', title: 'Cancellations', body: 'Please cancel or reschedule at least 24 hours in advance. Late cancellations forfeit the deposit.' },
  { key: 'late_arrival', title: 'Late arrivals', body: 'Arriving more than 15 minutes late may shorten your service or require rescheduling.' },
  { key: 'no_show', title: 'No-shows', body: 'Missed appointments without notice forfeit the deposit and may require full prepayment for future bookings.' },
  { key: 'pickup_timing', title: 'Pickup timing', body: 'Orders must be picked up during the scheduled window. Late pickups may not be accommodated.' },
  { key: 'final_payment', title: 'Final payment', body: 'The remaining balance is due at or before the time of service or pickup.' },
  { key: 'no_changes_after_deposit', title: 'No changes after deposit', body: 'Once a deposit has been paid, changes to the order may not be possible.' },
  { key: 'social_media', title: 'Photos & social media', body: 'We may photograph our work and share it on social media. Let us know if you prefer we do not.' },
  { key: 'right_to_refuse', title: 'Right to refuse service', body: 'We reserve the right to refuse or cancel service at our discretion.' },
]

/** The fields the dashboard's Booking rules tab edits (the hold time isn't editable). */
export const BOOKING_RULE_KEYS = [
  'slotIntervalMin', 'minNoticeMin', 'maxDaysAhead', 'dailyCap', 'approval', 'cancellationWindowHours',
  'allowCustomerReschedule', 'lateCancel', 'requestWithdraw', 'reminderHoursBefore', 'policies', 'deposit', 'depositRefund', 'payments', 'notifyOwnerEmail',
] as const
export type BookingRules = Pick<BookingSettings, (typeof BOOKING_RULE_KEYS)[number]>

/** Methods whose instructions need a handle (where customers send the money) */
export const METHODS_WITH_HANDLE: ManualMethod[] = ['zelle', 'venmo', 'cashapp']

export const SLOT_INTERVALS = [5, 10, 15, 20, 30, 45, 60, 90, 120] as const

export const bookingRulesSchema = bookingSettingsSchema
  .pick(Object.fromEntries(BOOKING_RULE_KEYS.map((k) => [k, true])) as { [K in (typeof BOOKING_RULE_KEYS)[number]]: true })
  .superRefine((r, ctx) => {
    if (r.deposit.type === 'fixed' && r.deposit.value < 100) ctx.addIssue({ code: 'custom', message: 'depositFixed', path: ['deposit', 'value'] })
    if (r.deposit.type === 'percent' && (r.deposit.value < 1 || r.deposit.value > 100)) ctx.addIssue({ code: 'custom', message: 'depositPercent', path: ['deposit', 'value'] })
    if (r.depositRefund.allowed && r.depositRefund.amount === 'percent' && (r.depositRefund.value < 1 || r.depositRefund.value > 100)) {
      ctx.addIssue({ code: 'custom', message: 'refundPercent', path: ['depositRefund', 'value'] })
    }
    if (r.depositRefund.allowed && r.depositRefund.amount === 'fixed' && r.depositRefund.value < 1) {
      ctx.addIssue({ code: 'custom', message: 'refundFixed', path: ['depositRefund', 'value'] })
    }
    for (const method of METHODS_WITH_HANDLE) {
      if (r.payments[method].enabled && !r.payments[method].handle.trim()) ctx.addIssue({ code: 'custom', message: 'handle', path: ['payments', method, 'handle'] })
    }
    if (new Set(r.policies.map((p) => p.title.trim().toLowerCase())).size !== r.policies.length) ctx.addIssue({ code: 'custom', message: 'duplicate', path: ['policies'] })
    if (new Set(r.reminderHoursBefore).size !== r.reminderHoursBefore.length) ctx.addIssue({ code: 'custom', message: 'duplicate', path: ['reminderHoursBefore'] })
  })

/** The rules tab's values merged into the stored settings, keeping what the tab doesn't edit. */
export function mergeBookingRules(stored: BookingSettings, rules: BookingRules): BookingSettings {
  return { ...stored, ...rules }
}
