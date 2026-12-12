'use client'

/** A status dropdown styled as a colored badge (lead status, client lifecycle, …). */
export default function BadgeSelect<T extends string>({
  value,
  options,
  labels,
  badgeClass,
  onChange,
}: {
  value: T
  options: readonly T[]
  labels: Record<T, string>
  badgeClass: (value: T) => string
  onChange: (value: T) => void
}) {
  return (
    <select
      value={value}
      onChange={(e) => onChange(e.target.value as T)}
      className={`text-xs font-semibold px-2 py-1 rounded cursor-pointer border-0 appearance-none ${badgeClass(value)}`}
    >
      {options.map((option) => (
        <option key={option} value={option}>
          {labels[option]}
        </option>
      ))}
    </select>
  )
}
