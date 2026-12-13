import { getBusinessContext } from '@/lib/auth/access'
import { getMessages } from '@/lib/i18n/server'
import PageHeader from '@/components/ui/PageHeader'
import { WebsiteTabs } from './WebsiteTabs'

export default async function WebsiteLayout({ children, params }: LayoutProps<'/app/[biz]/website'>) {
  const { biz } = await params
  const { business } = await getBusinessContext(biz, '/website')
  const m = await getMessages()
  return (
    <>
      <PageHeader title={m.website.title} description={m.website.description} />
      <WebsiteTabs slug={business.slug} />
      {children}
    </>
  )
}
