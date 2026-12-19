import type { Metadata } from 'next'
import { PreordyMoved } from '@/components/marketing/PreordyMoved'
import { marketingUrl } from '@/lib/brand'
import { translations } from '@/lib/translations'

/**
 * What preordy.com shows (src/proxy.ts rewrites every preordy.com path here, except old
 * storefront links, `/b/<slug>`, which go to the business's site). Also reachable on the marketing host.
 */
export const metadata: Metadata = {
  metadataBase: new URL(marketingUrl()),
  title: translations.en.preordyMoved.title,
  description: translations.en.preordyMoved.body,
}

export default function PreordyMovedPage() {
  return <PreordyMoved />
}
