/**
 * Tenant site sections, ported from InscrivoSites' components/sections and rebuilt on the brand
 * tokens. Each renders nothing when it has no content, so pages can list them unconditionally
 * inside a SectionStack.
 */
import type { Business } from '@/lib/businesses/model'
import type { Messages } from '@/lib/i18n/messages'
import { actionLinkProps, type SiteAction } from '@/lib/site/nav'
import type { WeeklyHoursRow } from '@/lib/availability/appointments'
import { WEEK_ORDER, type Closure } from '@/lib/hours/model'
import { formatDayRange } from '@/lib/time'
import { ORDER_PLATFORMS, ORDER_PLATFORM_LABELS, RATING_PLATFORM_LABELS, formatAddress, isGoogleMapsEmbed, type SiteContent } from '@/lib/site/schema'
import { completePairs } from '@/lib/site/sections'
import { mediaUrl } from '@/lib/media'
import { fmt } from '@/lib/i18n/locale'
import { Icon } from '@/components/ui/Icon'
import { cx } from '@/components/ui/cx'
import { Section, SectionHeading, siteButtonClasses } from './primitives'
import { SocialIcons } from './SocialLinks'

export function Hero({ business, m, action, secondary }: { business: Business; m: Messages; action: SiteAction; secondary?: SiteAction | null }) {
  const hero = mediaUrl(business.brand.heroImage)
  const logo = business.brand.showLogoInHero ? mediaUrl(business.brand.logo) : null
  const { headline, subheading } = business.site.hero
  const sub = subheading ?? business.site.tagline
  return (
    <section className="relative flex min-h-[70vh] items-center justify-center overflow-hidden">
      {hero ? (
        // eslint-disable-next-line @next/next/no-img-element -- owner uploads; dimensions unknown
        <img src={hero} alt="" className="absolute inset-0 h-full w-full object-cover" fetchPriority="high" />
      ) : (
        <div className="absolute inset-0 bg-brand" />
      )}
      <div className="absolute inset-0 bg-black/40" />
      <div className="relative z-10 mx-auto max-w-4xl px-4 py-16 text-center text-white">
        {logo && (
          // eslint-disable-next-line @next/next/no-img-element -- owner uploads
          <img src={logo} alt={headline ? business.name : ''} className="mx-auto mb-6 h-32 w-auto max-w-[18rem] object-contain drop-shadow-lg sm:h-44" />
        )}
        {(!logo || headline) && (
          <h1 className={cx('mb-5 font-brand font-bold leading-tight', logo ? 'text-3xl sm:text-5xl' : 'text-4xl sm:text-6xl')}>
            {headline ?? business.name}
          </h1>
        )}
        {logo && !headline && <h1 className="sr-only">{business.name}</h1>}
        {sub && <p className="mx-auto mb-9 max-w-2xl text-lg text-white/90 sm:text-xl">{sub}</p>}
        <div className="flex flex-col justify-center gap-3 sm:flex-row">
          <a {...actionLinkProps(action)} className={siteButtonClasses('solid', 'lg')}>{action.label}</a>
          {secondary && <a href={secondary.href} className={siteButtonClasses('outline', 'lg')}>{secondary.label}</a>}
        </div>
        <OrderLinks links={business.site.orderLinks} m={m} className="mt-6 justify-center" onImage />
      </div>
    </section>
  )
}

/** "Order on DoorDash" and friends. `onImage`: drawn over the hero photo, so white on dark. */
export function OrderLinks({ links, m, className, onImage = false }: { links: SiteContent['orderLinks']; m: Messages; className?: string; onImage?: boolean }) {
  const entries = ORDER_PLATFORMS.flatMap((p) => (links[p] ? [{ platform: p, url: links[p] }] : []))
  if (!entries.length) return null
  return (
    <ul className={cx('flex flex-wrap gap-2', className)}>
      {entries.map(({ platform, url }) => (
        <li key={platform}>
          <a href={url} target="_blank" rel="noreferrer"
            className={cx('inline-flex items-center gap-1.5 rounded-site px-4 py-2 text-sm font-semibold ring-1 transition',
              onImage ? 'bg-black/30 text-white ring-white/60 hover:bg-white hover:text-site-text' : 'bg-site-surface text-site-text ring-site-border hover:bg-brand hover:text-brand-contrast')}>
            {platform === 'online' ? m.site.orderOnline : fmt(m.site.orderOn, { platform: ORDER_PLATFORM_LABELS[platform] })}
            <Icon name="external" className="h-3.5 w-3.5" />
          </a>
        </li>
      ))}
    </ul>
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

function Stars({ rating, className = 'h-4 w-4', label }: { rating: number; className?: string; label?: string }) {
  return (
    <span className="flex gap-0.5 text-amber-400" {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })}>
      {Array.from({ length: 5 }, (_, n) => (
        <Icon key={n} name="star" filled={n < Math.round(rating)} className={className} />
      ))}
    </span>
  )
}

/** Overall ratings (★ 4.9 · 120 reviews · Google), linked to the business's page when given. */
function RatingBadges({ business, m }: { business: Business; m: Messages }) {
  const ratings = business.site.ratings.filter((r) => r.reviewCount > 0)
  if (!ratings.length) return null
  return (
    <ul className="mb-10 flex flex-wrap justify-center gap-3">
      {ratings.map((r) => {
        const platform = RATING_PLATFORM_LABELS[r.platform]
        const label = fmt(m.site.ratingSummary, { rating: r.rating.toFixed(1), count: r.reviewCount, platform })
        const body = (
          <>
            <span className="text-2xl font-bold">{r.rating.toFixed(1)}</span>
            <span className="flex flex-col items-start">
              <Stars rating={r.rating} />
              <span className="text-xs text-site-muted">{fmt(m.site.reviewCount, { n: r.reviewCount })} · {platform}</span>
            </span>
          </>
        )
        const classes = 'flex items-center gap-3 rounded-2xl bg-site-bg px-5 py-3 ring-1 ring-site-border'
        return (
          <li key={r.platform}>
            {r.url ? (
              <a href={r.url} target="_blank" rel="noreferrer" aria-label={label} className={`${classes} transition hover:ring-brand`}>{body}</a>
            ) : (
              <div role="img" aria-label={label} className={classes}>{body}</div>
            )}
          </li>
        )
      })}
    </ul>
  )
}

export function Reviews({ business, m }: { business: Business; m: Messages }) {
  const { reviews, ratings } = business.site
  if (!reviews.length && !ratings.some((r) => r.reviewCount > 0)) return null
  return (
    <Section>
      <SectionHeading>{m.site.reviews}</SectionHeading>
      <RatingBadges business={business} m={m} />
      {reviews.length > 0 && (
        <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
          {reviews.slice(0, 6).map((r, i) => {
            const source = r.source === 'Other' ? null : r.source
            return (
              <figure key={i} className="flex flex-col rounded-2xl bg-site-bg p-6 ring-1 ring-site-border">
                <Stars rating={r.rating} label={`${r.rating}/5`} />
                {r.text && <blockquote className="mt-3 flex-1 text-site-muted">“{r.text}”</blockquote>}
                <figcaption className="mt-4 text-sm font-semibold">
                  {r.author}
                  {(source || r.date) && <span className="font-normal text-site-muted"> · {[source, r.date].filter(Boolean).join(' · ')}</span>}
                  {r.url && (
                    <a href={r.url} target="_blank" rel="noreferrer" className="mt-1 block font-normal text-brand underline-offset-4 hover:underline">
                      {fmt(m.site.readReview, { source: source ?? r.url.replace(/^https?:\/\/(www\.)?/, '').split('/')[0] })}
                    </a>
                  )}
                </figcaption>
              </figure>
            )
          })}
        </div>
      )}
    </Section>
  )
}

/** Before/after pairs of a job (ported from InscrivoSites). Only complete pairs show. */
export function BeforeAfter({ business, m }: { business: Business; m: Messages }) {
  const pairs = completePairs(business.site.beforeAfter).flatMap((p) => {
    const before = mediaUrl(p.before)
    const after = mediaUrl(p.after)
    return before && after ? [{ ...p, beforeUrl: before, afterUrl: after }] : []
  })
  if (!pairs.length) return null
  const shot = (src: string, label: string) => (
    <div className="relative aspect-[4/3] overflow-hidden rounded-lg bg-site-surface">
      {/* eslint-disable-next-line @next/next/no-img-element -- owner uploads */}
      <img src={src} alt={label} loading="lazy" className="h-full w-full object-cover" />
      <span className="absolute left-2 top-2 rounded-full bg-black/70 px-2.5 py-0.5 text-xs font-semibold uppercase tracking-wide text-white">{label}</span>
    </div>
  )
  return (
    <Section>
      <SectionHeading>{m.site.beforeAfter}</SectionHeading>
      <div className="grid gap-6 lg:grid-cols-2">
        {pairs.map((p, i) => (
          <figure key={`${p.before}-${p.after}-${i}`} className="rounded-2xl bg-site-bg p-3 ring-1 ring-site-border sm:p-4">
            <div className="grid grid-cols-2 gap-2 sm:gap-3">
              {shot(p.beforeUrl, m.site.before)}
              {shot(p.afterUrl, m.site.after)}
            </div>
            {p.caption && <figcaption className="mt-3 text-center text-sm text-site-muted">{p.caption}</figcaption>}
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

export function HoursSection({ hours, closures = [], m, locale }: { hours: WeeklyHoursRow[]; closures?: Closure[]; m: Messages; locale: string }) {
  if (!hours.length && !closures.length) return null
  return (
    <Section>
      <SectionHeading>{m.site.hours}</SectionHeading>
      <div className="mx-auto max-w-md space-y-4">
        {closures.length > 0 && (
          <div role="note" className="rounded-2xl bg-site-surface px-6 py-4 ring-1 ring-site-border">
            <p className="font-medium">{m.site.upcomingClosures}</p>
            <ul className="mt-2 space-y-1 text-site-muted">
              {closures.map((c) => (
                <li key={c.id}>
                  <span className="text-site-text">{formatDayRange(c.from, c.to, locale)}</span>
                  {c.reason && <> · {c.reason}</>}
                </li>
              ))}
            </ul>
          </div>
        )}
        {hours.length > 0 && (
          <dl className="divide-y divide-site-border rounded-2xl bg-site-bg px-6 ring-1 ring-site-border">
            {WEEK_ORDER.map((d) => {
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
        )}
      </div>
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
            src={business.site.mapEmbedUrl && isGoogleMapsEmbed(business.site.mapEmbedUrl) ? business.site.mapEmbedUrl : `https://maps.google.com/maps?q=${encodeURIComponent(address)}&output=embed`}
          />
        )}
      </div>
    </Section>
  )
}
