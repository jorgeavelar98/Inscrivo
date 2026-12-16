import { getBusinessContext } from '@/lib/auth/access'
import { getBookingOffers } from '@/lib/booking/dashboard'
import { meetsNeed } from '@/lib/booking/offers'
import { getMessages } from '@/lib/i18n/server'
import { fmt } from '@/lib/i18n/locale'
import PageHeader from '@/components/ui/PageHeader'
import { NavigationScope } from '@/components/ui/navigation'
import { SectionContent } from '@/components/dashboard/SectionTabs'
import { SettingsTabs } from './SettingsTabs'
import { calendarFeedsAllowed } from './calendar/access'

export default async function SettingsLayout({ children, params }: LayoutProps<'/app/[biz]/settings'>) {
  const { biz } = await params
  const { business, db, can } = await getBusinessContext(biz, '/settings')
  const [m, offers] = await Promise.all([getMessages(), getBookingOffers(db, business.id)])
  return (
    <>
      <PageHeader title={m.settings.title} description={fmt(meetsNeed('bookingRules', offers) ? m.settings.description : m.settings.descriptionTeam, { business: business.name })} />
      <NavigationScope>
        <SettingsTabs slug={business.slug} showBooking={meetsNeed('bookingRules', offers)} showCalendar={calendarFeedsAllowed(business, can)} />
        <SectionContent>{children}</SectionContent>
      </NavigationScope>
    </>
  )
}
