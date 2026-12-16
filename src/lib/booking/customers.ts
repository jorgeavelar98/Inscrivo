import 'server-only'
import type { createAdminClient } from '@/lib/supabase/admin'
import type { Locale } from '@/lib/i18n/locale'
import type { VerifiedBooker } from './public'
import { toE164 } from './verification'

/**
 * Finds the customer by the verified email or phone (unique per business), or creates them. Stores
 * the language they're booking in (the latest booking's wins): every email to them is written in
 * it, whoever sends it (email-jobs.ts), so no trigger ever has to carry it.
 */
export async function upsertCustomer(admin: ReturnType<typeof createAdminClient>, bizId: string, booker: VerifiedBooker, name: string, phoneInput: string | null, locale: Locale): Promise<string> {
  const key = booker.channel === 'email' ? 'email' : 'phone'
  const phone = booker.channel === 'sms' ? booker.destination : phoneInput ? toE164(phoneInput) : null
  const find = () => admin.from('customers').select('id, phone').eq('business_id', bizId).eq(key, booker.destination).maybeSingle()
  const existing = (await find()).data
  if (existing) {
    const { error } = await admin.from('customers').update({ name, locale, ...(phone && !existing.phone ? { phone } : {}) }).eq('id', existing.id)
    // Another customer already has that phone: keep the name and language, skip the phone
    if (error?.code === '23505') await admin.from('customers').update({ name, locale }).eq('id', existing.id)
    else if (error) throw new Error(`customer update: ${error.message}`)
    return existing.id
  }
  const row = { business_id: bizId, name, email: booker.channel === 'email' ? booker.destination : null, phone, locale }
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
