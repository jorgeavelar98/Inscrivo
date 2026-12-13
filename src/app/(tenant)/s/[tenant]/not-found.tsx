'use client'

import { useMessages } from '@/lib/i18n/provider'
import { SiteButtonLink } from '@/components/site/primitives'

/** A missing page inside an existing tenant site (keeps the site's header and branding). */
export default function TenantNotFound() {
  const m = useMessages()
  return (
    <div className="mx-auto max-w-xl px-4 py-24 text-center">
      <h1 className="font-heading text-3xl font-bold">{m.site.notFoundTitle}</h1>
      <p className="mt-3 text-site-muted">{m.site.notFoundBody}</p>
      <SiteButtonLink href="/" className="mt-8">{m.site.backHome}</SiteButtonLink>
    </div>
  )
}
