import { NavLink } from '@/components/ui/navigation'
import { getMessages } from '@/lib/i18n/server'
import { marketingUrl } from '@/lib/brand'
import { Wordmark } from '@/components/ui/Wordmark'

/** Platform 404: unknown tenant hosts, unknown dashboard pages, and missing marketing pages. */
export default async function NotFound() {
  const m = await getMessages()
  return (
    <main className="flex flex-1 flex-col items-center justify-center px-4 py-24 text-center">
      <Wordmark className="text-2xl" />
      <h1 className="mt-8 text-3xl font-extrabold tracking-tight text-primary">{m.errors.notFoundTitle}</h1>
      <p className="mt-2 max-w-md text-muted">{m.errors.notFoundBody}</p>
      <NavLink href={marketingUrl('/')} className="mt-8 font-semibold text-accent-dark underline-offset-4 hover:underline">{marketingUrl('/').replace(/^https?:\/\//, '').replace(/\/$/, '')}</NavLink>
    </main>
  )
}
