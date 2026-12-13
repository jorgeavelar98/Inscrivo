import { getBusinessContext } from '@/lib/auth/access'
import { getMessages } from '@/lib/i18n/server'
import { fmt } from '@/lib/i18n/locale'
import PageHeader from '@/components/ui/PageHeader'
import { SettingsTabs } from './SettingsTabs'

export default async function SettingsLayout({ children, params }: LayoutProps<'/app/[biz]/settings'>) {
  const { biz } = await params
  const { business } = await getBusinessContext(biz, '/settings')
  const m = await getMessages()
  return (
    <>
      <PageHeader title={m.settings.title} description={fmt(m.settings.description, { business: business.name })} />
      <SettingsTabs slug={business.slug} />
      {children}
    </>
  )
}
