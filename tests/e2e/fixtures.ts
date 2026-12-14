import { adminClient } from '../db/local'
import { E2E_EMAIL_PREFIX } from './helpers'

/** Deletes the setup project's customers and their bookings (and leftovers from a crashed run). */
export async function removeFixtures() {
  const admin = adminClient()
  const { data: customers, error } = await admin.from('customers').select('id').like('email', `${E2E_EMAIL_PREFIX}%`)
  if (error) throw error
  const ids = customers.map((c) => c.id)
  if (!ids.length) return
  await admin.from('bookings').delete().in('customer_id', ids)
  await admin.from('customers').delete().in('id', ids)
}
