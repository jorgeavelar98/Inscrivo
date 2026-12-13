/**
 * What a new business starts with, per vertical: categories, hours, booking rules, policies and
 * the shape of its first catalog item. Add a vertical by adding an entry here (and its labels in
 * the i18n messages).
 */
import type { Vertical } from './model'
import type { BookingMode } from '@/lib/catalog/schema'
import { POLICY_PRESETS, type BookingSettings } from '@/lib/booking/settings'
import type { WeeklyHoursRow } from '@/lib/availability/appointments'
import type { Locale } from '@/lib/i18n/locale'

export interface VerticalTemplate {
  categories: Record<Locale, string[]>
  /** booking_mode and kind of the first item */
  firstItem: { bookingMode: BookingMode; kind: 'service' | 'product'; durationMin: number | null }
  hours: WeeklyHoursRow[]
  /** Weekly pickup windows (food) */
  pickupWindows: { weekday: number; start: string; end: string; capacity: number | null }[]
  settings: Partial<BookingSettings>
  policyKeys: string[]
}

const weekdays = (days: number[], start: string, end: string): WeeklyHoursRow[] => days.map((weekday) => ({ weekday, start, end }))

export const VERTICAL_TEMPLATES: Record<Vertical, VerticalTemplate> = {
  food: {
    categories: { en: ['Cakes', 'Cupcakes', 'Cookies'], es: ['Pasteles', 'Cupcakes', 'Galletas'] },
    firstItem: { bookingMode: 'preorder', kind: 'product', durationMin: null },
    hours: weekdays([2, 3, 4, 5, 6], '09:00', '17:00'),
    pickupWindows: [
      { weekday: 5, start: '15:00', end: '18:00', capacity: 20 },
      { weekday: 6, start: '10:00', end: '13:00', capacity: 20 },
    ],
    settings: { approval: 'manual', preorderLeadTimeMin: 48 * 60, maxDaysAhead: 60, deposit: { type: 'percent', value: 50 } },
    policyKeys: ['deposit_non_refundable', 'pickup_timing', 'final_payment', 'no_changes_after_deposit'],
  },
  beauty: {
    categories: { en: ['Manicure', 'Pedicure', 'Extras'], es: ['Manicure', 'Pedicure', 'Extras'] },
    firstItem: { bookingMode: 'appointment', kind: 'service', durationMin: 60 },
    hours: weekdays([1, 2, 3, 4, 5, 6], '09:00', '18:00'),
    pickupWindows: [],
    settings: { approval: 'auto', slotIntervalMin: 15, minNoticeMin: 120, maxDaysAhead: 60, cancellationWindowHours: 24 },
    policyKeys: ['cancellation', 'late_arrival', 'no_show'],
  },
  services: {
    categories: { en: ['Services'], es: ['Servicios'] },
    firstItem: { bookingMode: 'appointment', kind: 'service', durationMin: 60 },
    hours: weekdays([1, 2, 3, 4, 5], '08:00', '17:00'),
    pickupWindows: [],
    settings: { approval: 'manual', slotIntervalMin: 30, minNoticeMin: 24 * 60, maxDaysAhead: 90 },
    policyKeys: ['cancellation', 'right_to_refuse'],
  },
  other: {
    categories: { en: ['Services'], es: ['Servicios'] },
    firstItem: { bookingMode: 'appointment', kind: 'service', durationMin: 60 },
    hours: weekdays([1, 2, 3, 4, 5], '09:00', '17:00'),
    pickupWindows: [],
    settings: {},
    policyKeys: ['cancellation'],
  },
}

export function templatePolicies(vertical: Vertical) {
  const keys = VERTICAL_TEMPLATES[vertical].policyKeys
  return POLICY_PRESETS.filter((p) => keys.includes(p.key))
}
