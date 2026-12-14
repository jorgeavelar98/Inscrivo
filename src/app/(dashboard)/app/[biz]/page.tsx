import { getBusinessContext } from '@/lib/auth/access'
import { getMessages } from '@/lib/i18n/server'
import { getSiteUrl } from '@/lib/tenant/resolve'
import PageHeader from '@/components/ui/PageHeader'
import { Card } from '@/components/ui/Card'
import { ButtonLink } from '@/components/ui/Button'
import { Icon } from '@/components/ui/Icon'
import CopyButton from '@/components/ui/CopyButton'
import { cx } from '@/components/ui/cx'

export default async function OverviewPage({ params }: PageProps<'/app/[biz]'>) {
  const { biz } = await params
  const { business } = await getBusinessContext(biz)
  const m = await getMessages()
  const url = await getSiteUrl(business.slug)

  const checklist = [
    { done: Boolean(business.brand.logo || business.brand.heroImage), label: m.overview.setupBrand, href: `/${business.slug}/website` },
    { done: Boolean(business.site.tagline && (business.contact.phone || business.contact.email)), label: m.overview.setupContent, href: `/${business.slug}/website/content` },
  ]

  return (
    <>
      <PageHeader title={business.name} description={m.overview.greeting} />
      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="min-w-0 p-6">
          <h2 className="font-bold text-primary">{m.overview.yourSite}</h2>
          <p className="mt-1 text-sm text-muted">{m.overview.shareHint}</p>
          <div className="mt-4 flex items-center gap-2 rounded-xl border border-border bg-surface px-4 py-3">
            <span className="min-w-0 flex-1 truncate font-mono text-sm text-primary">{url.replace(/^https?:\/\//, '')}</span>
            <CopyButton value={url} label={m.common.copy} />
          </div>
          <ButtonLink href={url} target="_blank" variant="secondary" size="sm" className="mt-4">
            {m.overview.openSite} <Icon name="external" className="h-3.5 w-3.5" />
          </ButtonLink>
        </Card>

        <Card className="p-6">
          <h2 className="font-bold text-primary">{m.overview.setupTitle}</h2>
          {checklist.every((c) => c.done) ? (
            <p className="mt-3 text-sm text-success">{m.overview.setupComplete}</p>
          ) : (
            <ul className="mt-3 space-y-2">
              {checklist.map((c) => (
                <li key={c.label}>
                  <a href={c.href} className="flex items-center gap-3 rounded-lg px-2 py-1.5 text-sm hover:bg-neutral-soft">
                    <span className={cx('flex h-5 w-5 items-center justify-center rounded-full ring-1', c.done ? 'bg-success text-white ring-success' : 'ring-border')}>
                      {c.done && <Icon name="check" className="h-3 w-3" />}
                    </span>
                    <span className={cx(c.done && 'text-muted line-through')}>{c.label}</span>
                  </a>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
      <p className="mt-8 text-sm text-muted">{m.overview.comingSoon}</p>
    </>
  )
}
