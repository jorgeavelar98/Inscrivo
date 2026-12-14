'use server'

import { randomInt, randomUUID } from 'node:crypto'
import { cookies } from 'next/headers'
import { z } from 'zod'
import { ActionError, parseInput, runAction } from '@/lib/actions'
import { createAdminClient } from '@/lib/supabase/admin'
import { PLATFORM } from '@/lib/brand'
import { mediaUrl } from '@/lib/media'
import { renderEmail } from '@/lib/email/render'
import { sendEmail } from '@/lib/email/send'
import { sendSms } from '@/lib/notifications/sms'
import { env } from '@/lib/env'
import { fmt } from '@/lib/i18n/locale'
import { getLocale, getMessages } from '@/lib/i18n/server'
import { generateToken, hashToken } from '@/lib/tokens'
import type { Json } from '@/lib/db/types'
import { computeAppointmentSlots, horizonEnd } from '@/lib/availability/appointments'
import { addDays, localDateOf } from '@/lib/time'
import { getVerifiedBooker, loadBookableBusiness, primaryDomainOf, requesterHash, type VerifiedBooker } from './public'
import {
  CODE_TTL_MIN, MAX_CODES_PER_REQUESTER_HOUR, SESSION_COOKIE, SESSION_DAYS, canSendCode, checkCode, codeHashInput, destinationSchema, formatCode, maskDestination, toE164,
} from './verification'
import { getBookingSetup, getBusyRows, providersForItem } from './data'
import { bookingReference, buildAvailabilityInput, pickStaffForAny, planBooking, shouldAskProvider, type DepositCollection } from './plan'
import { answersInputSchema, checkAnswers, intakeFolder } from './intake'
import { auditEntry, type BookingStatus } from './status'
import type { PricingSnapshot } from './pricing'
import type { ManualMethod } from './settings'
import { manageUrl, notifyBookingPlaced } from './notify'
import { cardDepositsAvailable } from '@/lib/payments/deposit'

const BOOKING_UPLOADS_BUCKET = 'booking-uploads'

/**
 * The public booking flow's server actions (tenant host, no member session). Every input is
 * re-validated here and reads/writes use the admin client after checking the business.
 */

const businessId = z.string().uuid()

/** Why a code can't be sent or verified, for the flow's messages (m.book.codeErrors) */
export type CodeProblem = 'wrong' | 'expired' | 'locked' | 'used' | 'cooldown' | 'too_many' | 'send_failed'

async function requireBusiness(id: string) {
  const business = await loadBookableBusiness(id)
  if (!business) throw new ActionError('not_found')
  return business
}

const sendSchema = z.object({ businessId }).and(destinationSchema)

/** Sends a 6-digit code to the customer's email (or phone, when SMS is on). */
export async function sendBookingCode(input: unknown) {
  return runAction<{ masked: string } | { problem: CodeProblem }>(async () => {
    const { businessId: bizId, channel, destination } = parseInput(sendSchema, input)
    if (channel === 'sms' && !env.phoneOtpEnabled()) throw new ActionError('not_available')
    const business = await requireBusiness(bizId)
    const admin = createAdminClient()
    const now = new Date()
    const hourAgo = new Date(now.getTime() - 3_600_000).toISOString()
    const requester = await requesterHash()

    const [recent, byRequester] = await Promise.all([
      admin.from('booking_verifications').select('created_at').eq('business_id', bizId).eq('destination', destination).gt('created_at', hourAgo),
      admin.from('booking_verifications').select('id', { count: 'exact', head: true }).eq('requester_hash', requester).gt('created_at', hourAgo),
    ])
    if (recent.error || byRequester.error) throw new Error(`verification lookup: ${(recent.error ?? byRequester.error)?.message}`)
    if ((byRequester.count ?? 0) >= MAX_CODES_PER_REQUESTER_HOUR) return { problem: 'too_many' }
    const allowed = canSendCode(recent.data.map((r) => new Date(r.created_at)), now)
    if (!allowed.ok) return { problem: allowed.reason }

    const code = formatCode(randomInt(0, 1_000_000))
    const { data: row, error } = await admin
      .from('booking_verifications')
      .insert({
        business_id: bizId,
        channel,
        destination,
        code_hash: hashToken(codeHashInput(destination, code)),
        expires_at: new Date(now.getTime() + CODE_TTL_MIN * 60_000).toISOString(),
        requester_hash: requester,
      })
      .select('id')
      .single()
    if (error) throw new Error(`verification insert: ${error.message}`)

    const [m, locale] = await Promise.all([getMessages(), getLocale()])
    const vars = { code, business: business.name, minutes: CODE_TTL_MIN, platform: PLATFORM.name }
    let sent: boolean
    if (channel === 'sms') {
      ;({ sent } = await sendSms(destination, fmt(m.book.codeSms, vars)))
    } else {
      const { html, text } = renderEmail(
        { name: business.name, logoUrl: mediaUrl(business.brand.logo), color: business.brand.palette.primary },
        {
          lang: locale,
          preheader: fmt(m.book.codeBody, vars),
          heading: m.book.codeHeading,
          paragraphs: [fmt(m.book.codeBody, vars)],
          code,
          note: m.book.codeNote,
          footer: fmt(m.book.emailFooter, vars),
        },
      )
      ;({ sent } = await sendEmail({ to: destination, subject: fmt(m.book.codeSubject, vars), html, text, businessName: business.name, replyTo: business.contact.email }))
    }
    if (!sent) {
      // Verify checks only the newest code: an undelivered one would shadow the code the customer
      // already has, and it shouldn't count toward the resend limits either
      await admin.from('booking_verifications').delete().eq('id', row.id)
      return { problem: 'send_failed' }
    }
    return { masked: maskDestination(channel, destination) }
  })
}

const verifySchema = z.object({ businessId, code: z.string().trim().regex(/^\d{6}$/) }).and(destinationSchema)

/**
 * Checks the latest code for this destination. On success the device is remembered for this
 * business (a random session token in an httpOnly cookie; only its hash is stored).
 */
export async function verifyBookingCode(input: unknown) {
  return runAction<{ verified: true; destination: string } | { problem: CodeProblem }>(async () => {
    const { businessId: bizId, channel, destination, code } = parseInput(verifySchema, input)
    await requireBusiness(bizId)
    const admin = createAdminClient()
    const now = new Date()
    const { data: latest, error } = await admin
      .from('booking_verifications')
      .select('id, code_hash, attempts, expires_at, verified_at')
      .eq('business_id', bizId)
      .eq('channel', channel)
      .eq('destination', destination)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    if (error) throw new Error(`verification lookup: ${error.message}`)

    const matches = latest ? hashToken(codeHashInput(destination, code)) === latest.code_hash : false
    const verdict = checkCode(
      latest ? { attempts: latest.attempts, expiresAt: new Date(latest.expires_at), verifiedAt: latest.verified_at ? new Date(latest.verified_at) : null } : null,
      matches,
      now,
    )
    if (verdict !== 'ok' && verdict !== 'wrong') return { problem: verdict }

    // Every try uses up one attempt before its answer counts. The swap only succeeds if no other
    // request used this attempt first, so guesses sent all at once still get MAX_ATTEMPTS answers.
    const { data: tried, error: tryError } = await admin
      .from('booking_verifications')
      .update({ attempts: latest!.attempts + 1 })
      .eq('id', latest!.id)
      .eq('attempts', latest!.attempts)
      .select('id')
    if (tryError) throw new Error(`verification attempt: ${tryError.message}`)
    if (verdict === 'wrong' || !tried?.length) return { problem: 'wrong' }

    const token = generateToken()
    const sessionExpires = new Date(now.getTime() + SESSION_DAYS * 86_400_000)
    // Only an unverified row can be claimed, so two tabs racing with the same code can't both win
    const { data: claimed, error: claimError } = await admin
      .from('booking_verifications')
      .update({ verified_at: now.toISOString(), session_hash: hashToken(token), session_expires_at: sessionExpires.toISOString() })
      .eq('id', latest!.id)
      .is('verified_at', null)
      .select('id')
    if (claimError) throw new Error(`verification claim: ${claimError.message}`)
    if (!claimed?.length) return { problem: 'used' }

    ;(await cookies()).set(SESSION_COOKIE, token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      path: '/',
      expires: sessionExpires,
    })
    return { verified: true, destination }
  })
}

/** "Not you?": forgets the verified customer on this device. */
export async function forgetBooker(input: unknown) {
  return runAction(async () => {
    const { businessId: bizId } = parseInput(z.object({ businessId }), input)
    const jar = await cookies()
    const booker = await getVerifiedBooker(bizId)
    const token = jar.get(SESSION_COOKIE)?.value
    if (booker && token) {
      await createAdminClient().from('booking_verifications').update({ session_expires_at: new Date().toISOString() }).eq('session_hash', hashToken(token))
    }
    jar.delete(SESSION_COOKIE)
    return null
  })
}

// ── Availability, uploads and submit ────────────────────────────────────────────────────────────

const selectionsSchema = z.record(z.string().max(40), z.array(z.string().max(40)).max(50))
const localDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
const MAX_WINDOW_DAYS = 14

const availabilitySchema = z.object({
  businessId,
  itemId: z.string().uuid(),
  selections: selectionsSchema,
  /** null = anyone available */
  staffId: z.string().uuid().nullable(),
  from: localDate,
  to: localDate,
})

export interface DayAvailability {
  date: string
  times: { start: string; staffIds: string[] }[]
}

/** Open start times for a service (with its options) between two local dates (two weeks at most). */
export async function getAvailability(input: unknown) {
  return runAction<{ days: DayAvailability[]; lastDay: string }>(async () => {
    const { businessId: bizId, itemId, selections, staffId, from, to } = parseInput(availabilitySchema, input)
    const business = await requireBusiness(bizId)
    const tz = business.timezone
    const now = new Date()
    const lastDay = horizonEnd(now, tz, business.bookingSettings.maxDaysAhead)
    const end = to > addDays(from, MAX_WINDOW_DAYS - 1) ? addDays(from, MAX_WINDOW_DAYS - 1) : to
    const setup = await getBookingSetup(bizId)
    const item = setup.items.find((i) => i.id === itemId)
    if (!item) throw new ActionError('not_found')
    const all = providersForItem(setup, itemId)
    const providers = staffId ? all.filter((p) => p.id === staffId) : all
    if (!providers.length) throw new ActionError('not_found')
    const busy = await getBusyRows(bizId, from, end, tz)
    const days = computeAppointmentSlots(
      buildAvailabilityInput({ timezone: tz, now, from, to: end, settings: business.bookingSettings, item, selections, providers, schedules: setup.schedules, ...busy }),
    )
    return { days: days.map((d) => ({ date: d.date, times: d.slots.map((s) => ({ start: s.start, staffIds: s.staffIds })) })), lastDay }
  })
}

const INTAKE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'application/pdf'] as const
const INTAKE_EXT: Record<(typeof INTAKE_TYPES)[number], string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/heic': 'heic', 'application/pdf': 'pdf' }
const uploadSchema = z.object({ businessId, contentType: z.enum(INTAKE_TYPES), size: z.number().int().positive().max(10 * 1024 * 1024) })

/** A one-time signed URL for an intake file (inspiration photo, document). Verified customers only. */
export async function createIntakeUpload(input: unknown) {
  return runAction<{ path: string; token: string }>(async () => {
    const { businessId: bizId, contentType } = parseInput(uploadSchema, input)
    await requireBusiness(bizId)
    if (!(await getVerifiedBooker(bizId))) throw new ActionError('unauthenticated')
    const path = `${intakeFolder(bizId)}${randomUUID()}.${INTAKE_EXT[contentType]}`
    const { data, error } = await createAdminClient().storage.from(BOOKING_UPLOADS_BUCKET).createSignedUploadUrl(path)
    if (error || !data) throw new Error(`intake upload: ${error?.message ?? 'no data'}`)
    return { path: data.path, token: data.token }
  })
}

const submitSchema = z.object({
  businessId,
  itemId: z.string().uuid(),
  selections: selectionsSchema,
  staffId: z.string().uuid().nullable(),
  start: z.string().datetime({ offset: true }),
  name: z.string().trim().min(1).max(120),
  phone: z.string().trim().max(40).nullable().default(null),
  notes: z.string().trim().max(1000).nullable().default(null),
  answers: answersInputSchema.default([]),
  acceptPolicies: z.boolean(),
})

export interface BookingResult {
  reference: string
  manageToken: string
  status: BookingStatus
  startsAt: string
  endsAt: string
  staffName: string | null
  email: string | null
  pricing: PricingSnapshot
  deposit: { cents: number; collection: DepositCollection; methods: { method: ManualMethod; handle: string; instructions: string }[] }
}

/**
 * Places the booking. Everything is recomputed from the database: the item and options, the
 * price, the provider, and whether the start is still open. The database then guarantees no
 * double booking (exclusion constraint) and the daily cap (create_booking).
 */
export async function submitBooking(input: unknown) {
  return runAction<BookingResult>(async () => {
    const data = parseInput(submitSchema, input)
    const business = await requireBusiness(data.businessId)
    const booker = await getVerifiedBooker(business.id)
    if (!booker) throw new ActionError('unauthenticated')
    const settings = business.bookingSettings
    if (settings.policies.length && !data.acceptPolicies) throw new ActionError('invalid', 'Policies not accepted', { acceptPolicies: ['required'] })

    const setup = await getBookingSetup(business.id)
    const item = setup.items.find((i) => i.id === data.itemId)
    if (!item) throw new ActionError('not_found')
    const providers = providersForItem(setup, item.id)
    if (data.staffId && !providers.some((p) => p.id === data.staffId)) throw new ActionError('not_available')

    const { problems, snapshot: answers } = checkAnswers(item.customFields, data.answers, business.id)
    if (Object.keys(problems).length) {
      throw new ActionError('invalid', 'Answers', Object.fromEntries(Object.entries(problems).map(([id, p]) => [`answers.${id}`, [p]])))
    }

    const tz = business.timezone
    const now = new Date()
    const start = new Date(data.start).toISOString()
    const date = localDateOf(new Date(start), tz)
    const busy = await getBusyRows(business.id, date, date, tz)
    const considered = data.staffId ? providers.filter((p) => p.id === data.staffId) : providers
    const day = computeAppointmentSlots(
      buildAvailabilityInput({ timezone: tz, now, from: date, to: date, settings, item, selections: data.selections, providers: considered, schedules: setup.schedules, ...busy }),
    )[0]
    const slot = day?.slots.find((s) => s.start === start)
    if (!slot) throw new ActionError('not_available')
    const staffId = data.staffId ?? pickStaffForAny(slot.staffIds, busy.bookings, date, now)
    const provider = providers.find((p) => p.id === staffId)
    if (!staffId || !provider) throw new ActionError('not_available')
    // A solo provider isn't named anywhere in the flow, so the emails don't name them either
    const showProvider = shouldAskProvider(providers)

    const planned = planBooking({ item, selections: data.selections, provider, settings, cardAvailable: cardDepositsAvailable(business) })
    if (!planned.ok) throw new ActionError('invalid', 'Options', Object.fromEntries(planned.problems.map((p) => [`selections.${p.groupId}`, [p.code]])))
    const { plan } = planned

    const admin = createAdminClient()
    const customerId = await upsertCustomer(admin, business.id, booker, data.name, data.phone)
    const manageToken = generateToken()
    const payload = {
      business_id: business.id,
      type: 'appointment',
      status: plan.status,
      customer_id: customerId,
      staff_id: staffId,
      item_id: item.id,
      starts_at: start,
      ends_at: slot.endsByStaff[staffId],
      local_date: date,
      buffer_after_min: item.bufferAfterMin,
      items_snapshot: plan.pricing.lines.map((l) => ({ itemId: l.itemId, name: l.name, durationMin: l.durationMin, options: l.options.map((o) => o.label) })),
      pricing_snapshot: plan.pricing,
      payment_snapshot: plan.payment,
      answers,
      customer_notes: data.notes || null,
      manage_token_hash: hashToken(manageToken),
      policies_accepted_at: settings.policies.length ? now.toISOString() : null,
      audit: [auditEntry({ actor: 'customer', actorId: customerId, action: 'created', to: plan.status }, now)],
      daily_cap: settings.dailyCap,
    }

    let reference = ''
    let bookingId = ''
    for (let attempt = 0; ; attempt++) {
      reference = bookingReference(() => randomInt(0, 1_000_000) / 1_000_000)
      const { data: id, error } = await admin.rpc('create_booking', { p: { ...payload, reference } as unknown as Json })
      if (!error) {
        bookingId = id as string
        break
      }
      if (error.message.includes('SLOT_TAKEN')) throw new ActionError('slot_taken')
      if (error.message.includes('DAILY_CAP_REACHED')) throw new ActionError('daily_cap')
      // A clash on the short reference is retried with a new one
      if (error.code === '23505' && error.message.includes('reference') && attempt < 4) continue
      throw new Error(`create booking: ${error.message}`)
    }

    const methods = plan.deposit.methods.map((method) => ({ method, handle: settings.payments[method].handle, instructions: settings.payments[method].instructions }))
    const result: BookingResult = {
      reference,
      manageToken,
      status: plan.status,
      startsAt: start,
      endsAt: slot.endsByStaff[staffId],
      staffName: showProvider ? provider.name : null,
      email: booker.channel === 'email' ? booker.destination : null,
      pricing: plan.pricing,
      deposit: { cents: plan.deposit.cents, collection: plan.deposit.collection, methods },
    }
    const line = plan.pricing.lines[0]
    await notifyBookingPlaced({
      business,
      bookingId,
      customerLocale: await getLocale(),
      facts: {
        business: { name: business.name, phone: business.contact.phone, timezone: tz },
        customer: { name: data.name, email: result.email, phone: booker.channel === 'sms' ? booker.destination : data.phone ? toE164(data.phone) : null },
        reference,
        status: plan.status,
        startsAt: start,
        serviceName: item.name,
        options: line?.options.map((o) => o.label) ?? [],
        staffName: showProvider ? provider.name : null,
        totalCents: plan.pricing.totalCents,
        isEstimate: plan.pricing.isEstimate,
        deposit: result.deposit,
        notes: data.notes || null,
        answers: answers.map((a) => ({ label: a.label, value: a.value })),
        manageUrl: manageUrl(business, manageToken, await primaryDomainOf(business.id)),
      },
    })
    return result
  })
}

/** Finds the customer by the verified email or phone (unique per business), or creates them. */
async function upsertCustomer(admin: ReturnType<typeof createAdminClient>, bizId: string, booker: VerifiedBooker, name: string, phoneInput: string | null): Promise<string> {
  const key = booker.channel === 'email' ? 'email' : 'phone'
  const phone = booker.channel === 'sms' ? booker.destination : phoneInput ? toE164(phoneInput) : null
  const find = () => admin.from('customers').select('id, phone').eq('business_id', bizId).eq(key, booker.destination).maybeSingle()
  const existing = (await find()).data
  if (existing) {
    const { error } = await admin.from('customers').update({ name, ...(phone && !existing.phone ? { phone } : {}) }).eq('id', existing.id)
    // Another customer already has that phone: keep the name change, skip the phone
    if (error?.code === '23505') await admin.from('customers').update({ name }).eq('id', existing.id)
    else if (error) throw new Error(`customer update: ${error.message}`)
    return existing.id
  }
  const row = { business_id: bizId, name, email: booker.channel === 'email' ? booker.destination : null, phone }
  let { data, error } = await admin.from('customers').insert(row).select('id').single()
  if (error?.code === '23505') {
    // Either a parallel booking created them, or the optional phone belongs to someone else
    const again = (await find()).data
    if (again) return again.id
    ;({ data, error } = await admin.from('customers').insert({ ...row, phone: booker.channel === 'sms' ? phone : null }).select('id').single())
  }
  if (error || !data) throw new Error(`customer insert: ${error?.message ?? 'no data'}`)
  return data.id
}
