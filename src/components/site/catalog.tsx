/**
 * Tenant-site catalog sections: the services list or menu, the home page preview and an item's
 * own page. Styled only with the business's brand tokens. Services read as cards with photos;
 * menus read as compact rows (name … price) the way printed menus do.
 */
import type { Messages } from '@/lib/i18n/messages'
import type { CatalogItem } from '@/lib/catalog/schema'
import type { PublicCatalogView } from '@/lib/catalog/data'
import {
  catalogPath,
  deltaLabel,
  durationLabel,
  itemActionLabel,
  optionsSummary,
  previewItems,
  priceLabel,
  type CatalogPageKind,
} from '@/lib/catalog/present'
import { fmt } from '@/lib/i18n/locale'
import { mediaUrl } from '@/lib/media'
import { cx } from '@/components/ui/cx'
import { Icon } from '@/components/ui/Icon'
import { Container, Section, SectionHeading, siteButtonClasses } from './primitives'
import { SiteLink } from './SiteLink'

/** The booking flow, starting from this item. */
/** Where an item's button goes: the order flow for pickup items, the booking flow otherwise. */
export function bookHref(item: Pick<CatalogItem, 'slug' | 'bookingMode'>): string {
  return `/${item.bookingMode === 'preorder' ? 'order' : 'book'}/${encodeURIComponent(item.slug)}`
}

function Meta({ item, m, locale }: { item: CatalogItem; m: Messages; locale: string }) {
  const duration = item.kind === 'service' ? durationLabel(item.durationMin, m) : null
  return (
    <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
      <span className="font-semibold text-brand">{priceLabel(item, m, locale)}</span>
      {duration && (
        <span className="inline-flex items-center gap-1 text-site-muted">
          <Icon name="clock" className="h-3.5 w-3.5" />
          {duration}
        </span>
      )}
    </p>
  )
}

function ItemCard({ item, kind, m, locale }: { item: CatalogItem; kind: CatalogPageKind; m: Messages; locale: string }) {
  const photo = mediaUrl(item.photos[0]?.path)
  const action = itemActionLabel(item, m)
  const summary = optionsSummary(item, m)
  const href = catalogPath(kind, item.slug)
  return (
    <article className="flex flex-col overflow-hidden rounded-2xl bg-site-bg ring-1 ring-site-border transition hover:shadow-lg">
      {photo && (
        <SiteLink href={href} tabIndex={-1} aria-hidden="true" className="block aspect-[4/3] overflow-hidden bg-site-surface">
          {/* eslint-disable-next-line @next/next/no-img-element -- owner uploads; dimensions unknown */}
          <img src={photo} alt="" loading="lazy" className="h-full w-full object-cover transition duration-300 hover:scale-105" />
        </SiteLink>
      )}
      <div className="flex flex-1 flex-col p-5">
        <h3 className="font-heading text-xl font-bold">
          <SiteLink href={href} className="hover:text-brand">{item.name}</SiteLink>
        </h3>
        <div className="mt-1.5"><Meta item={item} m={m} locale={locale} /></div>
        {item.description && <p className="mt-3 line-clamp-3 text-site-muted">{item.description}</p>}
        {summary && <p className="mt-2 text-sm text-site-muted">{summary}</p>}
        {action && (
          <div className="mt-auto pt-5">
            <SiteLink href={bookHref(item)} className={cx(siteButtonClasses('solid'), 'w-full')}>{action}</SiteLink>
          </div>
        )}
      </div>
    </article>
  )
}

function MenuRow({ item, kind, m, locale }: { item: CatalogItem; kind: CatalogPageKind; m: Messages; locale: string }) {
  const photo = mediaUrl(item.photos[0]?.path)
  const summary = optionsSummary(item, m)
  const action = itemActionLabel(item, m)
  return (
    <li className="flex gap-4 py-5">
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-3">
          <h3 className="font-heading text-lg font-bold">
            <SiteLink href={catalogPath(kind, item.slug)} className="hover:text-brand">{item.name}</SiteLink>
          </h3>
          <span aria-hidden="true" className="min-w-4 flex-1 border-b border-dotted border-site-border" />
          <span className="shrink-0 font-semibold text-brand">{priceLabel(item, m, locale)}</span>
        </div>
        {item.description && <p className="mt-1 line-clamp-3 text-site-muted">{item.description}</p>}
        {summary && <p className="mt-1 text-sm text-site-muted">{summary}</p>}
        {action && (
          <SiteLink href={bookHref(item)} className="mt-2 inline-flex items-center gap-1 text-sm font-semibold text-brand underline-offset-4 hover:underline">
            {action}
            <Icon name="arrowRight" className="h-3.5 w-3.5" />
          </SiteLink>
        )}
      </div>
      {photo && (
        <SiteLink href={catalogPath(kind, item.slug)} tabIndex={-1} aria-hidden="true" className="h-24 w-24 shrink-0 overflow-hidden rounded-xl bg-site-surface sm:h-28 sm:w-28">
          {/* eslint-disable-next-line @next/next/no-img-element -- owner uploads */}
          <img src={photo} alt="" loading="lazy" className="h-full w-full object-cover" />
        </SiteLink>
      )}
    </li>
  )
}

function ItemGrid({ items, kind, m, locale }: { items: CatalogItem[]; kind: CatalogPageKind; m: Messages; locale: string }) {
  if (kind === 'menu') {
    return (
      <ul className="mx-auto grid max-w-5xl divide-y divide-site-border md:grid-cols-2 md:gap-x-12 md:divide-y-0 md:[&>li]:border-b md:[&>li]:border-site-border">
        {items.map((item) => <MenuRow key={item.id} item={item} kind={kind} m={m} locale={locale} />)}
      </ul>
    )
  }
  return (
    <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
      {items.map((item) => <ItemCard key={item.id} item={item} kind={kind} m={m} locale={locale} />)}
    </div>
  )
}

/** The full services list or menu: one section per category. */
export function CatalogSections({ view, m, locale }: { view: PublicCatalogView; m: Messages; locale: string }) {
  const many = view.sections.length > 1
  return (
    <>
      {many && (
        <nav aria-label={view.kind === 'menu' ? m.site.menu : m.site.services} className="sticky top-16 z-20 border-b border-site-border bg-site-bg/95 backdrop-blur">
          <Container className="scrollbar-hide flex gap-2 overflow-x-auto py-3">
            {view.sections.map((s, i) => (
              <a key={s.category?.id ?? 'other'} href={`#cat-${i}`} className="shrink-0 rounded-site px-4 py-1.5 text-sm font-semibold ring-1 ring-site-border hover:bg-brand hover:text-brand-contrast hover:ring-brand">
                {s.category?.name ?? m.site.moreItems}
              </a>
            ))}
          </Container>
        </nav>
      )}
      <div className="site-stack">
        {view.sections.map((s, i) => (
          <Section key={s.category?.id ?? 'other'} id={`cat-${i}`} className="scroll-mt-32">
            {(many || s.category) && <SectionHeading subtitle={s.category?.description}>{s.category?.name ?? m.site.moreItems}</SectionHeading>}
            <ItemGrid items={s.items} kind={view.kind} m={m} locale={locale} />
          </Section>
        ))}
      </div>
    </>
  )
}

/** Home page teaser: featured items first, linking to the full page. */
export function CatalogPreview({ view, m, locale }: { view: PublicCatalogView; m: Messages; locale: string }) {
  const items = previewItems(view.sections, 6)
  if (!items.length) return null
  const isMenu = view.kind === 'menu'
  return (
    <Section>
      <SectionHeading>{isMenu ? m.site.ourMenu : m.site.ourServices}</SectionHeading>
      <ItemGrid items={items} kind={view.kind} m={m} locale={locale} />
      <p className="mt-10 text-center">
        <SiteLink href={catalogPath(view.kind)} className={siteButtonClasses('solid')}>
          {isMenu ? m.site.viewFullMenu : m.site.viewAllServices}
          <Icon name="arrowRight" className="h-4 w-4" />
        </SiteLink>
      </p>
    </Section>
  )
}

function List({ title, items, ordered = false }: { title: string; items: string[]; ordered?: boolean }) {
  if (!items.length) return null
  const ListTag = ordered ? 'ol' : 'ul'
  return (
    <section>
      <h2 className="font-heading text-xl font-bold">{title}</h2>
      <ListTag className={cx('mt-3 space-y-2 text-site-muted', ordered ? 'list-decimal pl-5' : '')}>
        {items.map((text, i) => (
          <li key={i} className={ordered ? undefined : 'flex gap-2'}>
            {!ordered && <Icon name="check" className="mt-1 h-4 w-4 shrink-0 text-brand" />}
            <span>{text}</span>
          </li>
        ))}
      </ListTag>
    </section>
  )
}

/** An item's own page: photos, price and time, its choices, long-form details and the CTA. */
export function ItemDetail({ item, kind, m, locale }: { item: CatalogItem; kind: CatalogPageKind; m: Messages; locale: string }) {
  const photos = item.photos.flatMap((p) => mediaUrl(p.path) ?? [])
  const action = itemActionLabel(item, m)
  const d = item.details
  return (
    <Section>
      <SiteLink href={catalogPath(kind)} className="mb-8 inline-flex items-center gap-1.5 text-sm font-semibold text-site-muted hover:text-brand">
        <Icon name="arrowLeft" className="h-4 w-4" />
        {kind === 'menu' ? m.site.backToMenu : m.site.backToServices}
      </SiteLink>
      <div className={cx('grid gap-10', photos.length > 0 && 'lg:grid-cols-2')}>
        {photos.length > 0 && (
          <div className="grid gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element -- owner uploads */}
            <img src={photos[0]} alt={item.photos[0]?.alt ?? item.name} className="aspect-[4/3] w-full rounded-2xl object-cover" />
            {photos.length > 1 && (
              <div className="grid grid-cols-4 gap-3">
                {photos.slice(1, 5).map((url, i) => (
                  // eslint-disable-next-line @next/next/no-img-element -- owner uploads
                  <img key={url} src={url} alt={item.photos[i + 1]?.alt ?? ''} loading="lazy" className="aspect-square w-full rounded-xl object-cover" />
                ))}
              </div>
            )}
          </div>
        )}
        <div className="flex flex-col gap-8">
          <header>
            <h1 className="font-heading text-4xl font-bold md:text-5xl">{item.name}</h1>
            <div className="mt-3 text-lg"><Meta item={item} m={m} locale={locale} /></div>
            {item.description && <p className="mt-4 whitespace-pre-line text-lg leading-relaxed text-site-muted">{item.description}</p>}
            {action && <SiteLink href={bookHref(item)} className={cx(siteButtonClasses('solid', 'lg'), 'mt-6')}>{action}</SiteLink>}
          </header>

          {item.optionGroups.length > 0 && (
            <section>
              <h2 className="font-heading text-xl font-bold">{m.site.options}</h2>
              <div className="mt-3 space-y-5">
                {item.optionGroups.map((g) => (
                  <div key={g.id}>
                    <p className="font-semibold">
                      {g.name}
                      <span className="ml-2 text-sm font-normal text-site-muted">
                        {g.maxSelect === 1 ? m.site.chooseOne : g.maxSelect ? fmt(m.site.chooseUpTo, { n: g.maxSelect }) : m.site.chooseAny}
                        {(g.required || g.minSelect > 0) && ` · ${m.site.requiredChoice}`}
                      </span>
                    </p>
                    <ul className="mt-2 flex flex-wrap gap-2">
                      {g.options.map((o) => {
                        const price = deltaLabel(o.priceDeltaCents, locale)
                        const time = item.kind === 'service' && o.durationDeltaMin ? `+${durationLabel(o.durationDeltaMin, m)}` : null
                        return (
                          <li key={o.id} className="rounded-site bg-site-surface px-3 py-1.5 text-sm ring-1 ring-site-border">
                            {o.label}
                            {(price || time) && <span className="ml-1.5 text-site-muted">{[price, time].filter(Boolean).join(' · ')}</span>}
                          </li>
                        )
                      })}
                    </ul>
                  </div>
                ))}
              </div>
            </section>
          )}

          {d?.overview && (
            <section>
              <h2 className="font-heading text-xl font-bold">{m.site.overview}</h2>
              <div className="mt-3 space-y-3 leading-relaxed text-site-muted">
                {d.overview.split('\n\n').map((p, i) => <p key={i}>{p}</p>)}
              </div>
            </section>
          )}
          {d && <List title={m.site.options} items={item.optionGroups.length ? [] : d.options} />}
          {d && <List title={m.site.whatsIncluded} items={d.included} />}
          {d && <List title={m.site.notIncluded} items={d.notIncluded} />}
          {d && <List title={m.site.howItWorks} items={d.process} ordered />}
          {(d?.audience || d?.timeframe) && (
            <dl className="grid gap-4 sm:grid-cols-2">
              {d.audience && (
                <div className="rounded-2xl bg-site-surface p-5 ring-1 ring-site-border">
                  <dt className="font-semibold">{m.site.whoItsFor}</dt>
                  <dd className="mt-1 text-site-muted">{d.audience}</dd>
                </div>
              )}
              {d.timeframe && (
                <div className="rounded-2xl bg-site-surface p-5 ring-1 ring-site-border">
                  <dt className="font-semibold">{m.site.timeframe}</dt>
                  <dd className="mt-1 text-site-muted">{d.timeframe}</dd>
                </div>
              )}
            </dl>
          )}
        </div>
      </div>
    </Section>
  )
}
