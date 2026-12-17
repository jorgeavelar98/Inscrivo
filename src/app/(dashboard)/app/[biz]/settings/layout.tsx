import { allowedFeatures, getBusinessContext } from '@/lib/auth/access'
import { getMessages } from '@/lib/i18n/server'
import { fmt } from '@/lib/i18n/locale'
import PageHeader from '@/components/ui/PageHeader'
import { NavigationScope } from '@/components/ui/navigation'
import { SectionContent, SectionTabs } from '@/components/dashboard/SectionTabs'
import { tabFeatures, tabLinks } from '@/components/dashboard/section-tabs'
import { SETTINGS_TABS } from './tabs'

export default async function SettingsLayout({ children, params }: LayoutProps<'/app/[biz]/settings'>) {
  const { biz } = await params
  const ctx = await getBusinessContext(biz, '/settings')
  const { business } = ctx
  const [m, allowed] = await Promise.all([getMessages(), allowedFeatures(ctx, tabFeatures(SETTINGS_TABS))])
  return (
    <>
      <PageHeader title={m.settings.title} description={fmt(allowed.includes('bookingRules') ? m.settings.description : m.settings.descriptionTeam, { business: business.name })} />
      <NavigationScope>
        <SectionTabs base={`/${business.slug}/settings`} label={m.settings.title} tabs={tabLinks(SETTINGS_TABS, allowed, m)} />
        <SectionContent>{children}</SectionContent>
      </NavigationScope>
    </>
  )
}
