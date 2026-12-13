import { redirect } from 'next/navigation'
import { requireUser } from '@/lib/auth/session'
import { getMemberships } from '@/lib/auth/access'

/** app.<root>/ goes to the user's first business, or onboarding if they have none. */
export default async function DashboardHome() {
  const user = await requireUser('/')
  const memberships = await getMemberships(user.id)
  redirect(memberships.length ? `/${memberships[0].slug}` : '/onboarding')
}
