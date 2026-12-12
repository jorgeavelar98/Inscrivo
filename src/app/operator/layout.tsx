import { checkOperatorCookie } from '@/lib/operator-auth'
import Sidebar from './_components/Sidebar'

/**
 * Shell for every operator page: the sidebar and the warm content area, so a new section is
 * just a page plus an entry in Sidebar's OPERATOR_SECTIONS.
 *
 * The cookie check here only decides whether to draw the shell. It is not the access check:
 * layouts don't re-render on client navigation, so each page and API route still calls
 * checkOperatorCookie() itself.
 */
export default async function OperatorLayout({ children }: { children: React.ReactNode }) {
  const isAuthed = await checkOperatorCookie()
  if (!isAuthed) return children

  return (
    <div className="min-h-screen flex-1 bg-surface">
      <Sidebar />
      <div className="lg:pl-64">
        <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-10 lg:py-10">{children}</main>
      </div>
    </div>
  )
}
