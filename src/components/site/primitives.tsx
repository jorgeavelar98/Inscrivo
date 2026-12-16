import type { ComponentProps, ReactNode } from 'react'
import { cx } from '@/components/ui/cx'
import { SiteLink } from './SiteLink'

/** Tenant-site building blocks, all styled from the business's brand tokens (bg-brand, text-site-*). */

export function siteButtonClasses(variant: 'solid' | 'outline' | 'light' = 'solid', size: 'md' | 'lg' = 'md'): string {
  return cx(
    'inline-flex items-center justify-center gap-2 rounded-site font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2',
    size === 'lg' ? 'px-7 py-3.5 text-base' : 'px-5 py-2.5 text-sm',
    variant === 'solid' && 'bg-brand text-brand-contrast shadow-sm hover:brightness-110',
    variant === 'outline' && 'border-2 border-current hover:bg-white hover:text-site-text',
    variant === 'light' && 'bg-white text-gray-900 hover:bg-gray-100',
  )
}

export function SiteButtonLink({ variant, size, className, ...props }: ComponentProps<typeof SiteLink> & { variant?: 'solid' | 'outline' | 'light'; size?: 'md' | 'lg' }) {
  return <SiteLink className={cx(siteButtonClasses(variant, size), className)} {...props} />
}

export function Container({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cx('mx-auto w-full max-w-6xl px-4 sm:px-6 lg:px-8', className)}>{children}</div>
}

/** A page section; inside SectionStack its background alternates automatically. */
export function Section({ id, className, children }: { id?: string; className?: string; children: ReactNode }) {
  return (
    <section id={id} className={cx('py-14 md:py-20', className)}>
      <Container>{children}</Container>
    </section>
  )
}

export function SectionHeading({ children, subtitle, align = 'center' }: { children: ReactNode; subtitle?: ReactNode; align?: 'center' | 'left' }) {
  return (
    <div className={cx('mb-10', align === 'center' && 'text-center')}>
      <h2 className="font-heading text-3xl font-bold tracking-tight md:text-4xl">{children}</h2>
      <span aria-hidden="true" className={cx('mt-3 block h-1 w-14 rounded-full bg-brand', align === 'center' && 'mx-auto')} />
      {subtitle && <p className="mx-auto mt-4 max-w-2xl text-site-muted">{subtitle}</p>}
    </div>
  )
}

/** Wrap a page's sections so they alternate site background and surface. */
export function SectionStack({ children }: { children: ReactNode }) {
  return <div className="site-stack">{children}</div>
}

/** The title band at the top of inner pages. */
export function PageHero({ title, subtitle }: { title: string; subtitle?: string | null }) {
  return (
    <section className="bg-brand py-14 text-center text-brand-contrast md:py-20">
      <Container>
        <h1 className="font-heading text-4xl font-bold md:text-5xl">{title}</h1>
        {subtitle && <p className="mx-auto mt-3 max-w-2xl opacity-90">{subtitle}</p>}
      </Container>
    </section>
  )
}

/** A message about what the visitor just tried (a refused booking change, a failed step); nothing when there is none */
export function SiteAlert({ children, className }: { children: ReactNode; className?: string }) {
  if (!children) return null
  return <p role="alert" className={cx('rounded-xl border border-site-border bg-site-surface px-4 py-3 text-sm font-medium', className)}>{children}</p>
}
