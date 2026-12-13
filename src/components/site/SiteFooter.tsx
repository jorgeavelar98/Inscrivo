import type { Business } from '@/lib/businesses/model'
import type { Messages } from '@/lib/i18n/messages'
import type { SiteNavLink } from '@/lib/site/nav'
import { formatAddress } from '@/lib/site/schema'
import { PLATFORM, marketingUrl } from '@/lib/brand'
import { Container } from './primitives'
import { SocialIcons } from './SocialLinks'
import { SiteLink } from './SiteLink'

export function SiteFooter({ business, links, m }: { business: Business; links: SiteNavLink[]; m: Messages }) {
  const address = formatAddress(business.address)
  return (
    <footer className="border-t border-site-border bg-site-surface py-12 text-sm">
      <Container className="grid gap-8 md:grid-cols-3">
        <div>
          <p className="font-brand text-xl font-bold text-brand">{business.name}</p>
          {business.site.tagline && <p className="mt-2 text-site-muted">{business.site.tagline}</p>}
          <SocialIcons social={business.site.social} className="mt-4" />
        </div>
        <nav aria-label={m.site.menu}>
          <ul className="space-y-2">
            {links.map((l) => (
              <li key={l.href}><SiteLink href={l.href} className="hover:text-brand">{l.label}</SiteLink></li>
            ))}
          </ul>
        </nav>
        <div className="space-y-1 text-site-muted">
          {address && <p>{address}</p>}
          {business.contact.phone && <p><a href={`tel:${business.contact.phone}`} className="hover:text-brand">{business.contact.phone}</a></p>}
          {business.contact.email && <p><a href={`mailto:${business.contact.email}`} className="hover:text-brand">{business.contact.email}</a></p>}
        </div>
      </Container>
      <Container className="mt-10 flex flex-col items-center justify-between gap-2 border-t border-site-border pt-6 text-xs text-site-muted sm:flex-row">
        <p>© {new Date().getFullYear()} {business.name}. {m.site.allRightsReserved}</p>
        {!business.entitlements.removeBadge && (
          <a href={marketingUrl('/')} target="_blank" rel="noreferrer" className="hover:text-brand">
            {m.common.poweredBy} <span className="font-semibold">{PLATFORM.name}</span>
          </a>
        )}
      </Container>
    </footer>
  )
}
