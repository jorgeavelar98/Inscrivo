import 'server-only'
import type { createAdminClient } from '@/lib/supabase/admin'
import type { Locale } from '@/lib/i18n/locale'
import type { VerifiedBooker } from './public'
import { toE164 } from './verification'

type Admin = ReturnType<typeof createAdminClient>

export interface BookerCustomer {
  id: string
  name: string
  email: string | null
  phone: string | null
}

/**
 * Customer identity: a customer is found only by something they proved, never by a phone someone
 * typed. `customers.email` is only ever written from an email sign-in; a phone counts once it was
 * verified by SMS (`phone_verified_at`, migration 20261215235500_customer_identity). A typed phone
 * is only a way to reach them. Everything that trusts customer_id as "this booking is theirs"
 * (/account, the customer's own changes) relies on this, so it is the one way from a sign-in to
 * a customer.
 */
export async function findCustomerByBooker(db: Admin, businessId: string, booker: VerifiedBooker): Promise<BookerCustomer | null> {
  const query = db.from('customers').select('id, name, email, phone').eq('business_id', businessId)
  const { data, error } = await (booker.channel === 'email'
    ? query.eq('email', booker.destination)
    : query.eq('phone', booker.destination).not('phone_verified_at', 'is', null)
  ).maybeSingle()
  if (error) throw new Error(`customer lookup: ${error.message}`)
  return data
}

/**
 * Finds the customer behind the verified sign-in (findCustomerByBooker), or creates them. Stores
 * the language they're booking in (the latest booking's wins): every email to them is written in
 * it, whoever sends it (email-jobs.ts), so no trigger ever has to carry it. A phone typed with an
 * email sign-in is kept to reach them (when they have none yet), never as a way in.
 */
export async function upsertCustomer(admin: Admin, bizId: string, booker: VerifiedBooker, name: string, phoneInput: string | null, locale: Locale): Promise<string> {
  const sms = booker.channel === 'sms'
  const verifiedAt = sms ? new Date().toISOString() : null
  const typedPhone = !sms && phoneInput ? toE164(phoneInput) : null

  const find = () => findCustomerByBooker(admin, bizId, booker)
  const existing = await find()
  if (existing) {
    const { error } = await admin.from('customers').update({ name, locale, ...(typedPhone && !existing.phone ? { phone: typedPhone } : {}) }).eq('id', existing.id)
    if (error) throw new Error(`customer update: ${error.message}`)
    return existing.id
  }
  const row = {
    business_id: bizId,
    name,
    email: sms ? null : booker.destination,
    phone: sms ? booker.destination : typedPhone,
    phone_verified_at: verifiedAt,
    locale,
  }
  const { data, error } = await admin.from('customers').insert(row).select('id').single()
  if (error?.code === '23505') {
    // A parallel booking by the same person created them first
    const again = await find()
    if (again) return again.id
  }
  if (error || !data) throw new Error(`customer insert: ${error?.message ?? 'no data'}`)
  return data.id
}
