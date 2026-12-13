import { redirect } from 'next/navigation'
import { requireUser } from '@/lib/auth/session'
import { getMemberships } from '@/lib/auth/access'
import { isOperator } from '@/lib/operator-auth'
import { marketingUrl } from '@/lib/brand'
import { OPS_HOME } from '@/lib/operator-access'

/**
 * app.<root>/ goes to the user's first business. Someone with none goes to onboarding, except a
 * platform operator, who works from the operator console (and opens businesses from there).
 */
export default async function DashboardHome() {
  const user = await requireUser('/')
  const memberships = await getMemberships(user.id)
  if (memberships.length) redirect(`/${memberships[0].slug}`)
  redirect((await isOperator()) ? marketingUrl(OPS_HOME) : '/onboarding')
}
