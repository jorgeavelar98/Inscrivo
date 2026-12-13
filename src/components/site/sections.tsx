/**
 * Tenant site sections, ported from InscrivoSites' components/sections and rebuilt on the brand
 * tokens. Each renders nothing when it has no content, so pages can list them unconditionally
 * inside a SectionStack.
 */
import type { Business } from '@/lib/businesses/model'
import type { Messages } from '@/lib/i18n/messages'
import type { SiteAction } from '@/lib/site/nav'
import type { WeeklyHoursRow } from '@/lib/availability/appointments'
import { formatAddress } from '@/lib/site/schema'
import { mediaUrl } from '@/lib/media'
import { fmt } from '@/lib/i18n/locale'
import { Icon } from '@/components/ui/Icon'
import { Section, SectionHeading, siteButtonClasses } from './primitives'
import { SocialIcons } from './SocialLinks'

export function Hero({ business, action, secondary }: { business: Business; action: SiteAction; secondary?: SiteAction | null }) {
  const hero = mediaUrl(business.brand.heroImage)
  const logo = business.brand.showLogoInHero ? mediaUrl(business.brand.logo) : null
  return (
    <section className="relative flex min-h-[70vh] items-center justify-center overflow-hidden">
      {hero ? (
        // eslint-disable-next-line @next/next/no-img-element -- owner uploads; dimensions unknown
        <img src={hero} alt="" className="absolute inset-0 h-full w-full object-cover" fetchPriority="high" />
      ) : (
        <div className="absolute inset-0 bg-brand" />
      )}
      <div className="absolute inset-0 bg-black/40" />
      <div className="relative z-10 mx-auto max-w-4xl px-4 text-center text-white">
        {logo ? (
          // eslint-disable-next-line @next/next/no-img-element -- owner uploads
          <img src={logo} alt={business.name} className="mx-auto mb-6 h-32 w-auto max-w-[18rem] object-contain drop-shadow-lg sm:h-44" />
        ) : (
          <h1 className="mb-5 font-brand text-4xl font-bold leading-tight sm:text-6xl">{business.name}</h1>
        )}
        {business.site.tagline && <p className="mx-auto mb-9 max-w-2xl text-lg text-white/90 sm:text-xl">{business.site.tagline}</p>}
        <div className="flex flex-col justify-center gap-3 sm:flex-row">
          <a href={action.href} className={siteButtonClasses('solid', 'lg')}>{action.label}</a>
          {secondary && <a href={secondary.href} className={siteButtonClasses('outline', 'lg')}>{secondary.label}</a>}
        </div>
      </div>
    </section>
  )
}

export function AboutSection({ business, m, full = false }: { business: Business; m: Messages; full?: boolean }) {
  const text = full ? (business.site.story ?? business.site.description) : (business.site.description ?? business.site.story)
  if (!text) return null
  return (
    <Section>
      <SectionHeading subtitle={business.site.foundedYear ? fmt(m.site.since, { year: business.site.foundedYear }) : undefined}>
        {full ? m.site.ourStory : m.site.about}
      </SectionHeading>
      <div className="mx-auto max-w-3xl space-y-4 text-lg leading-relaxed text-site-muted">
        {(full ? text : text.split('\n\n')[0]).split('\n\n').map((p, i) => <p key={i}>{p}</p>)}
      </div>
      {!full && business.site.story && (
        <p className="mt-8 text-center"><a href="/about" className="font-semibold text-brand underline-offset-4 hover:underline">{m.site.ourStory} →</a></p>
      )}
    </Section>
  )
}

export function Highlights({ business, m }: { business: Business; m: Messages }) {
  const items = business.site.highlights
  if (!items.length) return null
  return (
    <Section>
      <SectionHeading>{m.site.whyUs}</SectionHeading>
      <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
        {items.map((h) => (
          <div key={h.title} className="rounded-2xl bg-site-bg p-6 ring-1 ring-site-border">
            <Icon name="check" className="h-6 w-6 text-brand" />
            <h3 className="mt-3 font-heading text-lg font-bold">{h.title}</h3>
            <p className="mt-1 text-site-muted">{h.text}</p>
          </div>
        ))}
      </div>
    </Section>
  )
}

export function Credentials({ business, m }: { business: Business; m: Messages }) {
  const items = business.site.credentials
  if (!items.length) return null
  return (
    <Section>
      <SectionHeading>{m.site.credentials}</SectionHeading>
      <ul className="mx-auto grid max-w-4xl gap-4 sm:grid-cols-2">
        {items.map((c) => (
          <li key={c.label} className="flex items-center gap-4 rounded-2xl bg-site-bg p-4 ring-1 ring-site-border">
            {c.image ? (
              // eslint-disable-next-line @next/next/no-img-element -- owner uploads
              <img src={mediaUrl(c.image) ?? ''} alt="" className="h-12 w-12 object-contain" />
            ) : (
              <Icon name="star" className="h-8 w-8 text-brand" />
            )}
            <span>
              <span className="block font-semibold">{c.label}</span>
              {c.detail && <span className="block text-sm text-site-muted">{c.detail}</span>}
            </span>
          </li>
        ))}
      </ul>
    </Section>
  )
}

export function Reviews({ business, m }: { business: Business; m: Messages }) {
  const reviews = business.site.reviews
  if (!reviews.length) return null
  return (
    <Section>
      <SectionHeading>{m.site.reviews}</SectionHeading>
      <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
        {reviews.slice(0, 6).map((r, i) => (
          <figure key={i} className="flex flex-col rounded-2xl bg-site-bg p-6 ring-1 ring-site-border">
            <div className="flex gap-0.5 text-amber-400" aria-label={`${r.rating}/5`}>
              {Array.from({ length: 5 }, (_, n) => (
                <Icon key={n} name="star" filled={n < Math.round(r.rating)} className="h-4 w-4" />
              ))}
            </div>
            <blockquote className="mt-3 flex-1 text-site-muted">“{r.text}”</blockquote>
            <figcaption className="mt-4 text-sm font-semibold">
              {r.author} <span className="font-normal text-site-muted">· {r.source}</span>
            </figcaption>
          </figure>
        ))}
      </div>
    </Section>
  )
}

function formatWallTime(time: string, locale: string): string {
  const [h, mi] = time.split(':').map(Number)
  return new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' }).format(Date.UTC(2000, 0, 1, h % 24, mi))
}

export function HoursSection({ hours, m, locale }: { hours: WeeklyHoursRow[]; m: Messages; locale: string }) {
  if (!hours.length) return null
  // Monday first
  const order = [1, 2, 3, 4, 5, 6, 0]
  return (
    <Section>
      <SectionHeading>{m.site.hours}</SectionHeading>
      <dl className="mx-auto max-w-md divide-y divide-site-border rounded-2xl bg-site-bg px-6 ring-1 ring-site-border">
        {order.map((d) => {
          const rows = hours.filter((h) => h.weekday === d)
          return (
            <div key={d} className="flex justify-between gap-4 py-3">
              <dt className="font-medium">{m.common.weekdays[d]}</dt>
              <dd className="text-right text-site-muted">
                {rows.length ? rows.map((r) => `${formatWallTime(r.start, locale)} – ${formatWallTime(r.end, locale)}`).join(', ') : m.site.closed}
              </dd>
            </div>
          )
        })}
      </dl>
    </Section>
  )
}

export function ContactSection({ business, m }: { business: Business; m: Messages }) {
  const address = formatAddress(business.address)
  const { phone, email } = business.contact
  if (!address && !phone && !email) return null
  const directions = address ? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(address)}` : null
  return (
    <Section>
      <SectionHeading>{m.site.location}</SectionHeading>
      <div className="mx-auto grid max-w-4xl gap-6 md:grid-cols-2">
        <div className="space-y-4 rounded-2xl bg-site-bg p-6 ring-1 ring-site-border">
          {address && (
            <p className="flex gap-3"><Icon name="mapPin" className="mt-0.5 h-5 w-5 text-brand" />{address}</p>
          )}
          {phone && (
            <p className="flex gap-3"><Icon name="phone" className="mt-0.5 h-5 w-5 text-brand" /><a href={`tel:${phone}`} className="hover:text-brand">{phone}</a></p>
          )}
          {email && (
            <p className="flex gap-3"><Icon name="mail" className="mt-0.5 h-5 w-5 text-brand" /><a href={`mailto:${email}`} className="break-all hover:text-brand">{email}</a></p>
          )}
          <SocialIcons social={business.site.social} />
          {directions && <a href={directions} target="_blank" rel="noreferrer" className={siteButtonClasses('solid')}>{m.site.getDirections}</a>}
        </div>
        {address && (
          <iframe
            title={m.site.location}
            className="min-h-72 w-full rounded-2xl ring-1 ring-site-border"
            loading="lazy"
            referrerPolicy="no-referrer-when-downgrade"
            src={business.site.mapEmbedUrl ?? `https://maps.google.com/maps?q=${encodeURIComponent(address)}&output=embed`}
          />
        )}
      </div>
    </Section>
  )
}
