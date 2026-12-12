import { checkOperatorCookie } from '@/lib/operator-auth'
import OperatorNav from './_components/OperatorNav'

/**
 * Shell for every operator page: background, width and the section tabs, so a new section is
 * just a page plus a tab in OperatorNav.
 *
 * The cookie check here only decides whether to draw the shell. It is not the access check:
 * layouts don't re-render on client navigation, so each page and API route still calls
 * checkOperatorCookie() itself.
 */
export default async function OperatorLayout({ children }: { children: React.ReactNode }) {
  const isAuthed = await checkOperatorCookie()
  if (!isAuthed) return children

  return (
    <div className="min-h-screen bg-gray-50 p-6">
      <div className="max-w-7xl mx-auto">
        <OperatorNav />
        {children}
      </div>
    </div>
  )
}
