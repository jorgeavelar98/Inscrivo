import type { Metadata } from 'next'
import { getMessages } from '@/lib/i18n/server'
import { SitePreviewFrame } from './SitePreviewFrame'

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getMessages()).website.livePreview }
}

/**
 * The page inside the Website tabs' phone preview, at app.<root>/_preview. The folder is named
 * %5Fpreview because Next treats `_` folders as private; the underscore keeps the path from ever
 * clashing with a business slug. It holds no data of its own: the tabs send it, from the same
 * origin only.
 */
export default function SitePreviewPage() {
  return <SitePreviewFrame />
}
