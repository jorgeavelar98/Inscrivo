import { NavLink } from '@/components/ui/navigation'
import { notFound } from 'next/navigation'
import { z } from 'zod'
import { getBusinessContext } from '@/lib/auth/access'
import { getBookingOffers } from '@/lib/booking/dashboard'
import { meetsNeed } from '@/lib/booking/offers'
import { getMessages } from '@/lib/i18n/server'
import { getStaffDetail } from '@/lib/staff/data'
import { localDateOf } from '@/lib/time'
import PageHeader from '@/components/ui/PageHeader'
import { Icon } from '@/components/ui/Icon'
import { StaffEditors } from './StaffEditors'

export async function generateMetadata() {
  const m = await getMessages()
  return { title: m.nav.staff }
}

export default async function StaffMemberPage({ params }: PageProps<'/app/[biz]/staff/[id]'>) {
  const { biz, id } = await params
  // The id goes into a query filter; anything but a UUID is simply not found
  if (!z.string().uuid().safeParse(id).success) notFound()
  const { business, db, can } = await getBusinessContext(biz, `/staff/${id}`)
  if (!can('staff:write') || !meetsNeed('appointments', await getBookingOffers(db, business.id))) notFound()
  const tz = business.timezone
  const today = localDateOf(new Date(), tz)
  const [detail, m] = await Promise.all([getStaffDetail(db, business.id, id, tz, today), getMessages()])
  if (!detail) notFound()
  return (
    <>
      <NavLink href={`/${business.slug}/staff`} className="mb-4 inline-flex items-center gap-1 text-sm font-medium text-muted hover:text-primary">
        <Icon name="arrowLeft" className="h-4 w-4" />
        {m.staff.back}
      </NavLink>
      <PageHeader title={detail.staff.name} />
      <StaffEditors businessId={business.id} slug={business.slug} detail={detail} timezone={tz} today={today} />
    </>
  )
}
