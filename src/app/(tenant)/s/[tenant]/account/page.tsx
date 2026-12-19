import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { getTenantPage } from '@/lib/tenant/page'
import { getCatalogView } from '@/lib/catalog/data'
import { customerAllows, getVerifiedBooker } from '@/lib/booking/public'
import { CUSTOMER_ACCESS_ERRORS, customerAccess } from '@/lib/booking/customer-access'
import { signedInCustomer } from '@/lib/booking/customer'
import { customerAccountRows } from '@/lib/booking/account'
import { accountSections, type AccountEntry } from '@/lib/booking/account-list'
import { cardAcceptanceCached } from '@/lib/payments/deposit'
import { phoneVerificationEnabled } from '@/lib/platform/settings'
import { fmt, type Locale } from '@/lib/i18n/locale'
import type { Messages } from '@/lib/i18n/messages'
import { formatMoney } from '@/lib/money'
import { formatDateTime } from '@/lib/time'
import { Icon } from '@/components/ui/Icon'
import { SiteAlert } from '@/components/site/primitives'
import { SiteLink } from '@/components/site/SiteLink'
import { AccountSignIn, AccountWho } from '@/components/site/booking/AccountSignIn'

export async function generateMetadata({ params }: PageProps<'/s/[tenant]/account'>): Promise<Metadata> {
  const { business, m } = await getTenantPage((await params).tenant)
  const view = await getCatalogView(business)
  return { title: view.bookable ? m.site.myBookings : m.site.myOrders, robots: { index: false, follow: false } }
}

/**
 * A customer's own bookings and orders at this business: signed in with the booking flow's code
 * (this device, a week), each opening its own page with the same actions as its manage link.
 */
export default async function AccountPage({ params }: PageProps<'/s/[tenant]/account'>) {
  const { business, m, locale } = await getTenantPage((await params).tenant)
  const view = await getCatalogView(business)
  // A locked business, or one whose plan dropped booking, still shows what it already took: the
  // customer can open each one and cancel it
  if (await customerAllows(business, 'view')) notFound()
  // Why nothing new can be booked here, when it can't (locked, or a plan without booking)
  const closed = customerAccess(business, 'book')
  const title = view.bookable ? m.site.myBookings : m.site.myOrders
  const booker = await getVerifiedBooker(business.id)
  if (!booker) {
    return (
      <div className="mx-auto w-full max-w-xl px-4 py-12 sm:px-6">
        <h1 className="font-heading text-3xl font-bold">{title}</h1>
        <AccountSignIn businessId={business.id} phoneEnabled={await phoneVerificationEnabled()} />
      </div>
    )
  }
  const customer = await signedInCustomer(business.id)
  const [rows, cards] = await Promise.all([customer ? customerAccountRows(business.id, customer.id) : [], cardAcceptanceCached(business)])
  const { upcoming, past } = accountSections(rows, cards)
  return (
    <div className="mx-auto w-full max-w-xl px-4 py-12 sm:px-6">
      <h1 className="font-heading text-3xl font-bold">{title}</h1>
      <AccountWho businessId={business.id} destination={booker.destination} />
      {closed && <SiteAlert className="mt-4">{m.errors[CUSTOMER_ACCESS_ERRORS[closed]]}</SiteAlert>}
      {!upcoming.length && !past.length ? (
        <div className="mt-8 rounded-xl border border-site-border bg-site-surface px-4 py-6 text-sm">
          <p className="font-semibold">{m.account.none}</p>
          <p className="mt-1 text-site-muted">{fmt(m.account.noneHint, { destination: booker.destination })}</p>
        </div>
      ) : (
        <>
          {upcoming.length > 0 && <Section title={m.account.upcoming} entries={upcoming} m={m} locale={locale} timezone={business.timezone} />}
          {past.length > 0 && <Section title={m.account.past} entries={past} m={m} locale={locale} timezone={business.timezone} />}
        </>
      )}
    </div>
  )
}

function Section({ title, entries, m, locale, timezone }: { title: string; entries: AccountEntry[]; m: Messages; locale: Locale; timezone: string }) {
  return (
    <section className="mt-8">
      <h2 className="text-sm font-semibold uppercase tracking-wider text-site-muted">{title}</h2>
      <ul className="mt-3 divide-y divide-site-border rounded-xl border border-site-border bg-site-surface">
        {entries.map((e) => (
          <li key={e.id}>
            <SiteLink href={`/account/${e.reference}`} className="flex items-center gap-3 px-4 py-3">
              <span className="min-w-0 flex-1">
                <span className="block truncate font-semibold">{e.title || (e.type === 'preorder' ? m.order.orderTitle : m.book.bookingTitle)}</span>
                <span className="block text-sm text-site-muted">{formatDateTime(e.startsAt, timezone, locale)}</span>
                <span className="mt-1 flex flex-wrap gap-x-3 text-xs font-semibold">
                  <span className="uppercase tracking-wider text-brand">{m.book.status[e.status]}</span>
                  {e.pay?.kind === 'pay' && <span>{fmt(m.paymentEmail.payDepositCta, { amount: formatMoney(e.pay.owed.cents, locale) })}</span>}
                  {e.pay?.kind === 'held' && <span>{m.pay.heldOptions}</span>}
                </span>
              </span>
              <Icon name="chevronRight" className="h-5 w-5 shrink-0 text-site-muted" />
            </SiteLink>
          </li>
        ))}
      </ul>
    </section>
  )
}
