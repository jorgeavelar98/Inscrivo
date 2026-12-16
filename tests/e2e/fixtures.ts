import { adminClient } from '../db/local'
import { E2E_EMAIL_PREFIX } from './helpers'

/**
 * Deletes the setup project's customers and their bookings (and leftovers from a crashed run), and
 * the sign-in codes sent to fixture addresses, so a run never hits the hourly code limits of the
 * last one (they count per address and per requester, and every test runs from 127.0.0.1).
 */
export async function removeFixtures() {
  const admin = adminClient()
  const codes = await admin.from('booking_verifications').delete().like('destination', `${E2E_EMAIL_PREFIX}%`)
  if (codes.error) throw codes.error
  const { data: customers, error } = await admin.from('customers').select('id').like('email', `${E2E_EMAIL_PREFIX}%`)
  if (error) throw error
  const ids = customers.map((c) => c.id)
  if (!ids.length) return
  await admin.from('bookings').delete().in('customer_id', ids)
  await admin.from('customers').delete().in('id', ids)
}
