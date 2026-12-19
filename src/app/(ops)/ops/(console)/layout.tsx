import type { Viewport } from 'next'
import { headers } from 'next/headers'
import { requireOperator } from '@/lib/operator-auth'
import { OPS_HOME } from '@/lib/operator-access'
import { REQUEST_PATH_HEADER } from '@/lib/routing'
import { ToastProvider } from '@/components/ui/Toast'
import OperatorShell from './_components/Sidebar'

/**
 * The operator console: the shell, behind the operator gate. Checking here, above loading.tsx,
 * means a full page load gets a real 307 to /ops/login or a 403 before anything streams. Layouts
 * don't re-run on client navigation, so each page calls requireOperator() and each API route
 * operatorApiError() as well. Sign-in and the 403 page live outside this group, without the shell.
 */
/** The phone tab bar reaches the screen's edge; the shell pads by env(safe-area-inset-*) itself. */
export const viewport: Viewport = { viewportFit: 'cover' }

export default async function OperatorConsoleLayout({ children }: { children: React.ReactNode }) {
  const path = (await headers()).get(REQUEST_PATH_HEADER) ?? OPS_HOME
  const email = await requireOperator(path)
  return (
    <ToastProvider>
      <OperatorShell email={email}>{children}</OperatorShell>
    </ToastProvider>
  )
}
