export const dynamic = 'force-dynamic'

import { redirect } from 'next/navigation'
import { checkOperatorCookie } from '@/lib/operator-auth'
import Unauthorized from './_components/Unauthorized'

export default async function OperatorPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>
}) {
  const params = await searchParams
  const token = params.token

  if (token) {
    const tokenStr = Array.isArray(token) ? token[0] : token
    redirect(`/api/operator/auth?token=${encodeURIComponent(tokenStr)}`)
  }

  const isAuthed = await checkOperatorCookie()
  if (!isAuthed) return <Unauthorized />

  // The clients overview read the legacy clients tables, which moved to legacy_inscrivo.
  // It comes back, reading public.businesses, when the operator pages are ported (PLAN.md).
  redirect('/ops/leads')
}
