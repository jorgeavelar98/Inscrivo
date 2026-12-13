import { readableOn } from '@/lib/branding/css'
import { cx } from '@/components/ui/cx'

/**
 * A business's identity as a compact block: its logo on a white tile (logos are often dark on
 * transparent, so they need a light backing), or a monogram in its brand color. The name wraps to
 * two lines at most. Used where the dashboard presents itself as the business's own product.
 */
export function BusinessMark({
  name,
  logoUrl,
  color,
  size = 'md',
  showName = true,
  nameLines = 2,
  className,
  nameClassName,
}: {
  name: string
  logoUrl: string | null
  /** #rrggbb brand color for the monogram */
  color: string
  size?: 'sm' | 'md' | 'lg'
  showName?: boolean
  /** 1 truncates the name on one line (tight bars); 2 wraps it to two */
  nameLines?: 1 | 2
  className?: string
  nameClassName?: string
}) {
  const tile = { sm: 'h-7 w-7 text-xs rounded-md', md: 'h-10 w-10 text-base rounded-lg', lg: 'h-14 w-14 text-xl rounded-xl' }[size]
  const initial = Array.from(name.trim())[0]?.toUpperCase() ?? '?'
  return (
    <span className={cx('flex min-w-0 items-center gap-3', className)}>
      {logoUrl ? (
        <span className={cx('flex shrink-0 items-center justify-center overflow-hidden bg-white p-1 ring-1 ring-black/5', tile)}>
          {/* eslint-disable-next-line @next/next/no-img-element -- user-uploaded logo of unknown size */}
          <img src={logoUrl} alt="" className="h-full w-full object-contain" />
        </span>
      ) : (
        <span aria-hidden="true" className={cx('flex shrink-0 items-center justify-center font-extrabold', tile)} style={{ background: color, color: readableOn(color) }}>
          {initial}
        </span>
      )}
      {showName && (
        <span className={cx('min-w-0 font-bold leading-tight', nameLines === 1 ? 'truncate' : 'line-clamp-2 break-words', nameClassName)} title={name}>
          {name}
        </span>
      )}
    </span>
  )
}
