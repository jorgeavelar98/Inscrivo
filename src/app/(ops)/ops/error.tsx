'use client'

import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'

/**
 * Shown inside the operator shell (sidebar stays) when a page's data fails to load, e.g. a dropped
 * connection on a phone. "Try again" re-fetches the page without a full reload.
 */
export default function OperatorError({ error, unstable_retry }: { error: Error & { digest?: string }; unstable_retry: () => void }) {
  return (
    <Card className="mx-auto max-w-lg p-8 text-center">
      <h1 className="text-xl font-extrabold tracking-tight text-primary">Couldn’t load this page</h1>
      <p className="mt-2 text-pretty text-muted">
        Something went wrong while loading the data. Check your connection and try again.
      </p>
      {error.digest && <p className="mt-2 font-mono text-xs text-muted/70">Ref {error.digest}</p>}
      <Button className="mt-6" size="md" onClick={() => unstable_retry()}>
        Try again
      </Button>
    </Card>
  )
}
