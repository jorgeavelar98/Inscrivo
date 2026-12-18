import type { Metadata } from 'next'
import { notFound, redirect } from 'next/navigation'
import { getTenantPage } from '@/lib/tenant/page'
import { loadBookingByToken } from '@/lib/booking/public'
import { acceptanceOf, cardTermsCached } from '@/lib/payments/deposit'
import { syncBookingSession, type SyncedSession } from '@/lib/payments/checkout'
import { payStep } from '@/lib/payments/owed'
import { holdSecondsLeft } from '@/lib/payments/hold'
import { fmt } from '@/lib/i18n/locale'
import { formatMoney } from '@/lib/money'
import { formatInZone } from '@/lib/time'
import { Icon } from '@/components/ui/Icon'
import { SiteAlert, siteButtonClasses } from '@/components/site/primitives'
import { PayActions } from './PayActions'

export async function generateMetadata({ params }: PageProps<'/s/[tenant]/booking/[token]/pay'>): Promise<Metadata> {
  const { m } = await getTenantPage((await params).tenant)
  return { title: m.pay.title, robots: { index: false, follow: false } }
}

/**
 * Paying a deposit by card: where Stripe Checkout returns the customer (success and cancel), and
 * where a held booking or a deposit owed later is paid. Asks Stripe how the payment stands on
 * every visit, so a paid booking shows as paid without waiting for the webhook.
 */
export default async function PayPage({ params, searchParams }: PageProps<'/s/[tenant]/booking/[token]/pay'>) {
  const { tenant, token } = await params
  const query = await searchParams
  const { business, m, locale } = await getTenantPage(tenant)
  let booking = await loadBookingByToken(business.id, token)
  if (!booking) notFound()
  const sessionId = typeof query.session_id === 'string' && query.session_id.startsWith('cs_') ? query.session_id : null

  let synced: SyncedSession | null = null
  try {
    synced = await syncBookingSession({ business, bookingId: booking.id, sessionId, manageToken: token })
  } catch (error) {
    // Stripe or the database didn't answer: show what is stored; the webhook applies it later
    console.error('[pay] sync session failed:', error instanceof Error ? error.message : error)
  }
  const outcome = synced?.outcome ?? null
  if (outcome) booking = (await loadBookingByToken(business.id, token)) ?? booking

  const p = m.pay
  const order = booking.type === 'preorder'
  const manage = `/booking/${token}`
  const again = order ? '/order' : '/book'
  const now = new Date()
  // The one card rule: a deposit owed later is offered only while the business takes cards, and
  // nothing while it can't take card money at all (locked, a plan without deposits…)
  const input = { status: booking.status, payment: booking.payment, endsAt: booking.endsAt, isEstimate: booking.pricing.isEstimate }
  const terms = await cardTermsCached(business)
  const step = payStep(input, acceptanceOf(terms), now)
  const owed = step?.kind === 'pay' ? step.owed : null
  const amount = formatMoney(owed?.cents ?? booking.payment.depositCents, locale)
  const when = formatInZone(booking.startsAt, business.timezone, locale, { weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' })

  // Money that couldn't be applied is going back (refund_due: Stripe hasn't taken it yet; the tick
  // retries), told the way the refund email tells it (returnedKind)
  if (synced?.returned === 'paid_twice') redirect(`${manage}?notice=paid_twice`)
  if (synced?.returned) {
    const lost = synced.returned === 'not_held'
    const action = lost ? { href: again, label: order ? p.orderAgain : p.bookAgain } : { href: manage, label: order ? p.viewOrder : p.viewBooking }
    return <Notice icon="info" title={p.refundedTitle} body={lost ? p.refundedBody : p.returnedOtherBody} action={action} />
  }
  // Paid: the booking's own page says the rest
  if (!owed && booking.payment.depositStatus === 'paid') redirect(`${manage}?notice=paid`)

  const heldSeconds = booking.status === 'awaiting_payment' ? holdSecondsLeft(booking.holdExpiresAt, now) : 0
  // A hold the business can't take card money for now: the time stays held until it runs out, so
  // the customer is told why and can let it go at once
  const refused = heldSeconds > 0 && step?.kind === 'held' ? terms.hold : null
  if (refused) {
    return (
      <Shell title={p.heldTitle} subtitle={`${booking.serviceName} · ${when}`}>
        <SiteAlert>{m.errors[refused]}</SiteAlert>
        <PayActions businessId={business.id} token={token} amount={amount} holdEndsAt={booking.holdExpiresAt} canPay={false} canRelease manageHref={manage} order={order} />
      </Shell>
    )
  }
  if (owed?.purpose === 'hold' && heldSeconds > 0) {
    return (
      <Shell title={p.heldTitle} subtitle={`${booking.serviceName} · ${when}`}>
        <p className="text-site-muted">{fmt(order ? p.heldOrderBody : p.heldBody, { amount })}</p>
        {query.canceled && <p className="mt-3 rounded-site bg-site-surface px-4 py-3 text-sm">{p.canceledAtStripe}</p>}
        <PayActions businessId={business.id} token={token} amount={amount} holdEndsAt={booking.holdExpiresAt} canRelease manageHref={manage} order={order} />
      </Shell>
    )
  }
  // A hold that ended, told as it ended (holdEnd): one still waiting past its time ran out too. A
  // booking the business canceled or declined goes to its own page, which says so
  const ended = booking.status === 'awaiting_payment' ? 'ran_out' : booking.holdEnd
  if (ended) {
    const released = ended === 'let_go'
    return <Notice icon="clock" title={released ? p.releasedTitle : p.endedTitle} body={released ? p.releasedBody : p.endedBody} action={{ href: again, label: order ? p.orderAgain : p.bookAgain }} />
  }
  if (owed?.purpose === 'later') {
    return (
      <Shell title={p.title} subtitle={`${booking.serviceName} · ${when}`}>
        <p className="text-site-muted">{fmt(p.laterBody, { amount, business: business.name })}</p>
        {outcome === 'open' && sessionId && <p className="mt-3 text-sm text-site-muted">{p.processing}</p>}
        <PayActions businessId={business.id} token={token} amount={amount} holdEndsAt={null} canRelease={false} manageHref={manage} order={order} />
      </Shell>
    )
  }
  redirect(manage)
}

function Shell({ title, subtitle, children }: { title: string; subtitle: string; children: React.ReactNode }) {
  return (
    <div className="mx-auto w-full max-w-xl px-4 py-12 sm:px-6">
      <h1 className="font-heading text-3xl font-bold">{title}</h1>
      <p className="mt-2 text-sm font-semibold text-brand">{subtitle}</p>
      <div className="mt-6">{children}</div>
    </div>
  )
}

function Notice({ icon, title, body, action }: { icon: 'info' | 'clock'; title: string; body: string; action: { href: string; label: string } }) {
  return (
    <div className="mx-auto w-full max-w-xl px-4 py-12 text-center sm:px-6">
      <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-site-surface text-brand">
        <Icon name={icon} className="h-7 w-7" />
      </span>
      <h1 className="mt-5 font-heading text-3xl font-bold">{title}</h1>
      <p className="mx-auto mt-3 max-w-md text-site-muted">{body}</p>
      <a href={action.href} className={`${siteButtonClasses('solid')} mt-8`}>{action.label}</a>
    </div>
  )
}
