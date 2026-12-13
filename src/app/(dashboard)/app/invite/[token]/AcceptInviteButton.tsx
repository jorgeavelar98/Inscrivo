'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { acceptInvite } from '@/lib/team/actions'
import { useMessages } from '@/lib/i18n/provider'
import { Button } from '@/components/ui/Button'
import { Alert } from '@/components/ui/Alert'

export function AcceptInviteButton({ token }: { token: string }) {
  const m = useMessages()
  const router = useRouter()
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()
  return (
    <div className="mt-6 space-y-3">
      {error && <Alert tone="danger">{error}</Alert>}
      <Button
        variant="dark"
        size="lg"
        className="w-full"
        disabled={pending}
        onClick={() =>
          start(async () => {
            setError(null)
            const result = await acceptInvite({ token })
            if (result.ok) router.push(`/${result.data.slug}`)
            else setError(m.errors[result.error])
          })
        }
      >
        {pending ? m.invite.accepting : m.invite.accept}
      </Button>
    </div>
  )
}
