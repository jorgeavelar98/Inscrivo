import { checkOperatorCookie } from '@/lib/operator-auth'
import OperatorShell from './_components/Sidebar'

/**
 * Shell for every operator page. The cookie check here only decides whether to draw the shell;
 * layouts don't re-render on client navigation, so each page and API route still calls
 * checkOperatorCookie() itself.
 */
export default async function OperatorLayout({ children }: { children: React.ReactNode }) {
  if (!(await checkOperatorCookie())) return children
  return <OperatorShell>{children}</OperatorShell>
}
