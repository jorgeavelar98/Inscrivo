import { notFound } from 'next/navigation'
import { getBusinessContext } from '@/lib/auth/access'
import { getTeam } from '@/lib/team/data'
import { TeamManager } from './TeamManager'

export default async function TeamPage({ params }: PageProps<'/app/[biz]/settings/team'>) {
  const { biz } = await params
  const { business, user, role, via, db, can } = await getBusinessContext(biz, '/settings/team')
  if (!can('team:manage')) notFound()
  const team = await getTeam(db, business.id)
  return <TeamManager businessId={business.id} businessName={business.name} actor={{ userId: user.id, role, via }} team={team} />
}
