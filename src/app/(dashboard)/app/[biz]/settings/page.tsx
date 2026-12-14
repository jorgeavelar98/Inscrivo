import { redirect } from 'next/navigation'

/** Settings has no page of its own yet: open its first tab. */
export default async function SettingsIndex({ params }: PageProps<'/app/[biz]/settings'>) {
  const { biz } = await params
  redirect(`/${biz}/settings/booking`)
}
