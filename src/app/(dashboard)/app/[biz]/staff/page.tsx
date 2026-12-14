import { notFound } from 'next/navigation'
import { getBusinessContext } from '@/lib/auth/access'
import { getBookingOffers } from '@/lib/booking/dashboard'
import { meetsNeed } from '@/lib/booking/offers'
import { getMessages } from '@/lib/i18n/server'
import { getStaffList } from '@/lib/staff/data'
import PageHeader from '@/components/ui/PageHeader'
import { StaffList } from './StaffList'

export async function generateMetadata() {
  const m = await getMessages()
  return { title: m.nav.staff }
}

export default async function StaffPage({ params }: PageProps<'/app/[biz]/staff'>) {
  const { biz } = await params
  const { business, db, can } = await getBusinessContext(biz, '/staff')
  if (!can('staff:write') || !meetsNeed('appointments', await getBookingOffers(db, business.id))) notFound()
  const [staff, m] = await Promise.all([getStaffList(db, business.id), getMessages()])
  return (
    <>
      <PageHeader title={m.nav.staff} description={m.staff.description} />
      <StaffList businessId={business.id} slug={business.slug} staff={staff} limit={business.entitlements.staffCount} />
    </>
  )
}
