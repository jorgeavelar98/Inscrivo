import { Badge } from './Badge'
import type { Tone } from './tones'

/**
 * A status badge driven by a domain vocabulary: pass the value, its label and a tone map, e.g.
 * <StatusPill value={b.status} labels={m.bookingStatus} tones={BOOKING_STATUS_TONES} />.
 */
export function StatusPill<T extends string>({
  value,
  labels,
  tones,
  className,
}: {
  value: T
  labels: Record<T, string>
  tones: Record<T, Tone>
  className?: string
}) {
  return (
    <Badge tone={tones[value] ?? 'neutral'} className={className}>
      {labels[value] ?? value}
    </Badge>
  )
}
