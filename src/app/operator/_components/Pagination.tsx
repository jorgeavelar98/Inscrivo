import { Button } from '@/components/ui/Button'
import { Icon } from '@/components/ui/Icon'

/** "Showing 1–50 of 412" with Previous / Next. Pages are 1-based. */
export default function Pagination({
  page,
  pageSize,
  total,
  onPageChange,
}: {
  page: number
  pageSize: number
  total: number
  onPageChange: (page: number) => void
}) {
  const first = total === 0 ? 0 : (page - 1) * pageSize + 1
  const last = Math.min(page * pageSize, total)

  return (
    <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-sm text-muted">
      <p>
        Showing{' '}
        <span className="font-semibold text-foreground tabular-nums">
          {first}–{last}
        </span>{' '}
        of <span className="font-semibold text-foreground tabular-nums">{total.toLocaleString('en-US')}</span>
      </p>
      <div className="flex gap-2">
        <Button variant="secondary" size="sm" disabled={page <= 1} onClick={() => onPageChange(page - 1)}>
          <Icon name="chevronLeft" />
          Previous
        </Button>
        <Button variant="secondary" size="sm" disabled={last >= total} onClick={() => onPageChange(page + 1)}>
          Next
          <Icon name="chevronRight" />
        </Button>
      </div>
    </div>
  )
}
